//! `cfdiff OLD NEW`, or git's diff and merge drivers: see docs/cfdiff.md.

mod merge;
mod render;
mod text;

use cf_formats::diff::{DetailedDiff, diff_detailed};
use cf_formats::{Document, FileKind};
use render::Out;
use std::ffi::{OsStr, OsString};
use std::io::{IsTerminal, Write};
use std::process::{Command, ExitCode, Stdio};

const USAGE: &str = "\
usage:
  cfdiff [--color=WHEN] [--text] OLD NEW
  cfdiff --merge BASE OURS THEIRS [MARKER-SIZE [PATH]]

Shows what changed in a Crossfire map or arch file, object by object, and
in any other file line by line. /dev/null as OLD or NEW is a file that is
not there. The exit status is 0 when the files are the same, 1 when they
differ and 2 when something went wrong.

  --color=WHEN  always, never or auto (the default: as git is set up)
  --text        show the changed lines of maps and arch files too

As git's diff driver (the exit status is then 0, also for changes):

  git config diff.crossfire.command cfdiff
  echo '*.arc diff=crossfire' >> .git/info/attributes

--merge merges what changed from BASE to THEIRS into OURS: line by line
as git does and, if that has conflicts, tile by tile for maps. The exit
status is 0, 1 for conflicts (which OURS then has marked) and 129 when
something went wrong. As git's merge driver:

  git config merge.crossfire.driver 'cfdiff --merge %O %A %B %L %P'";

/// What to compare, from the command line.
#[derive(Default)]
struct Job {
    /// Called by git for one path of a `git diff`.
    driver: bool,
    old_name: String,
    new_name: String,
    old: OsString,
    new: OsString,
    old_mode: String,
    new_mode: String,
    /// Git's lines on a rename or copy.
    notes: String,
}

fn main() -> ExitCode {
    let mut color = "auto".to_string();
    let mut with_text = false;
    let mut args: Vec<OsString> = std::env::args_os().skip(1).collect();
    // Options come first; git puts its own arguments after them.
    while let Some(a) = args.first().and_then(|a| a.to_str()).map(str::to_string) {
        match a.as_str() {
            "-h" | "--help" => {
                println!("{USAGE}");
                return ExitCode::SUCCESS;
            }
            "--version" => {
                println!("cfdiff {}", env!("CARGO_PKG_VERSION"));
                return ExitCode::SUCCESS;
            }
            "--merge" => return merge::run(&args[1..]),
            "--text" => with_text = true,
            "--color=always" | "--color=never" | "--color=auto" => {
                color = a["--color=".len()..].to_string();
            }
            "--" => {
                args.remove(0);
                break;
            }
            _ if a.starts_with('-') && a.len() > 1 => {
                return fail(&format!("unknown option {a}\n\n{USAGE}"));
            }
            _ => break,
        }
        args.remove(0);
    }
    let from_git = std::env::var_os("GIT_DIFF_PATH_COUNTER").is_some();
    let name = |a: &OsStr| a.to_string_lossy().into_owned();
    let job = match args.as_slice() {
        // Git, for a path with merge conflicts.
        [path] if from_git => {
            let line = format!("* Unmerged path {}\n", render::shown(&name(path)));
            return finish(line.as_bytes(), ExitCode::SUCCESS);
        }
        [old, new] => Job {
            old_name: name(old),
            new_name: name(new),
            old: old.clone(),
            new: new.clone(),
            ..Job::default()
        },
        // path old-file old-hex old-mode new-file new-hex new-mode, and for
        // a rename or copy the new path and lines that describe it.
        [path, old, _, old_mode, new, _, new_mode, rest @ ..]
            if rest.is_empty() || rest.len() == 2 =>
        {
            Job {
                driver: true,
                old_name: name(path),
                new_name: name(rest.first().unwrap_or(path)),
                old: old.clone(),
                new: new.clone(),
                old_mode: name(old_mode),
                new_mode: name(new_mode),
                notes: rest.get(1).map(|n| name(n)).unwrap_or_default(),
            }
        }
        _ => return fail(USAGE),
    };
    let color = match color.as_str() {
        "always" => true,
        "never" => false,
        _ => git_wants_color(),
    };
    match compare(&job, color, with_text) {
        Ok((out, differ)) => finish(&out, ExitCode::from(u8::from(differ && !job.driver))),
        Err(e) => fail(&e),
    }
}

fn fail(e: &str) -> ExitCode {
    eprintln!("cfdiff: {e}");
    ExitCode::from(2)
}

/// Writes the output. A reader that has seen enough (a pager that was
/// quit) is not an error.
fn finish(out: &[u8], code: ExitCode) -> ExitCode {
    let mut stdout = std::io::stdout().lock();
    match stdout.write_all(out).and_then(|()| stdout.flush()) {
        Err(e) if e.kind() != std::io::ErrorKind::BrokenPipe => fail(&e.to_string()),
        _ => code,
    }
}

/// Whether to use colour: git knows its own settings, and whether the
/// output goes to its pager.
fn git_wants_color() -> bool {
    if std::env::var_os("NO_COLOR").is_some_and(|v| !v.is_empty()) {
        return false;
    }
    let tty = std::io::stdout().is_terminal();
    Command::new("git")
        .args(["config", "--get-colorbool", "color.diff"])
        .arg(if tty { "true" } else { "false" })
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .and_then(|o| match o.stdout.trim_ascii() {
            b"true" => Some(true),
            b"false" => Some(false),
            _ => None,
        })
        .unwrap_or(tty)
}

/// A file's bytes; `None` for `/dev/null`, a file that is not there.
fn read(path: &OsStr) -> Result<Option<Vec<u8>>, String> {
    if path == "/dev/null" {
        return Ok(None);
    }
    std::fs::read(path)
        .map(Some)
        .map_err(|e| format!("{}: {e}", path.to_string_lossy()))
}

/// The file as a map or arch file, if it is one.
fn document(bytes: &[u8]) -> Option<Document> {
    let doc = cf_formats::parse(std::str::from_utf8(bytes).ok()?).ok()??;
    // Treasure lists and others have `arch` lines too, but no map header.
    let is_map = || doc.objects().next().is_some_and(|o| o.name == "map");
    (doc.kind == FileKind::Arch || is_map()).then_some(doc)
}

/// What changed object by object, when each side that is there is a map, or
/// each is an arch file.
fn structure(old: Option<&[u8]>, new: Option<&[u8]>) -> Option<DetailedDiff> {
    let parse = |side: Option<&[u8]>| match side {
        None => Some(None),
        Some(bytes) => document(bytes).map(Some),
    };
    let (a, b) = (parse(old)?, parse(new)?);
    diff_detailed(a.as_ref(), b.as_ref())
}

/// The output, and whether the files differ.
fn compare(job: &Job, color: bool, with_text: bool) -> Result<(Vec<u8>, bool), String> {
    let (old, new) = (read(&job.old)?, read(&job.new)?);
    let mut out = Out::new(color);
    let same = old == new;
    if same && !job.driver {
        return Ok((out.bytes, false));
    }
    let found = if same {
        None
    } else {
        structure(old.as_deref(), new.as_deref())
    };
    heading(&mut out, job, old.is_some(), new.is_some());
    if same {
        return Ok((out.bytes, false));
    }
    let mut lines = true;
    if let Some(d) = &found {
        let listed = render::structure(&mut out, d, old.is_none() || new.is_none());
        lines = with_text || !d.complete || !listed;
        if lines && listed {
            out.title(if d.complete {
                "Changed lines"
            } else {
                "Changed lines (not all of these changes are listed above)"
            });
        }
    }
    if lines {
        let no_file = "/dev/null".to_string();
        let label = |there: bool, side: &str, name: &str| match there {
            true => prefixed(job, side, name),
            false => no_file.clone(),
        };
        let from = label(old.is_some(), "a", &job.old_name);
        let to = label(new.is_some(), "b", &job.new_name);
        text::diff(
            &mut out,
            old.as_deref().unwrap_or_default(),
            new.as_deref().unwrap_or_default(),
            &from,
            &to,
        )?;
    }
    Ok((out.bytes, true))
}

/// A path as git shows it in a diff.
fn prefixed(job: &Job, side: &str, name: &str) -> String {
    if job.driver {
        render::shown(&format!("{side}/{name}"))
    } else {
        render::shown(name)
    }
}

fn heading(out: &mut Out, job: &Job, old: bool, new: bool) {
    out.title(&format!(
        "diff {} {}",
        prefixed(job, "a", &job.old_name),
        prefixed(job, "b", &job.new_name)
    ));
    match (old, new) {
        (false, true) if job.driver => out.title(&format!("new file mode {}", job.new_mode)),
        (true, false) if job.driver => out.title(&format!("deleted file mode {}", job.old_mode)),
        (false, true) => out.title("new file"),
        (true, false) => out.title("deleted file"),
        _ if job.old_mode != job.new_mode => {
            out.title(&format!("old mode {}", job.old_mode));
            out.title(&format!("new mode {}", job.new_mode));
        }
        _ => {}
    }
    for note in job.notes.lines().filter(|l| !l.starts_with("index ")) {
        out.title(note);
    }
}
