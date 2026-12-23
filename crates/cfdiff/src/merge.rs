//! Git's merge driver: git's own line by line merge and, where that has
//! conflicts, a merge of maps tile by tile.

use cf_formats::Sides;
use std::ffi::OsString;
use std::process::{Command, ExitCode, Stdio};

/// Git takes a status above 128 as a failure, not a conflict.
const FAILED: u8 = 129;

/// `args`: the files base, ours and theirs, and perhaps the length of the
/// conflict markers and the path merged. The result goes into ours.
pub fn run(args: &[OsString]) -> ExitCode {
    match merge(args) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(e) => {
            eprintln!("cfdiff: {e}");
            ExitCode::from(FAILED)
        }
    }
}

/// Whether it merged without conflicts.
fn merge(args: &[OsString]) -> Result<bool, String> {
    let (files, rest) = match args {
        [base, ours, theirs, rest @ ..] if rest.len() <= 2 => ([base, ours, theirs], rest),
        _ => return Err("--merge needs BASE OURS THEIRS [MARKER-SIZE [PATH]]".into()),
    };
    let marker_size = match rest.first() {
        None => 7,
        Some(n) => n
            .to_str()
            .and_then(|n| n.parse::<u32>().ok())
            .filter(|n| *n > 0)
            .ok_or("the marker size is a number")?,
    };
    let path = crate::render::shown(&rest.get(1).unwrap_or(files[1]).to_string_lossy());
    let mut sides = Vec::new();
    for f in files {
        sides.push(std::fs::read(f).map_err(|e| format!("{}: {e}", f.to_string_lossy()))?);
    }
    if sides.iter().any(|s| s.contains(&0)) {
        // As git does: ours stays, and it is a conflict.
        eprintln!("cfdiff: {path}: binary files are not merged");
        return Ok(false);
    }
    let maps: Vec<Option<&str>> = sides.iter().map(|s| map_text(s)).collect();
    let (lines, clean) = by_lines(&sides, marker_size)?;
    let write = |bytes: &[u8]| {
        std::fs::write(files[1], bytes).map_err(|e| format!("{}: {e}", files[1].to_string_lossy()))
    };
    let [Some(base), Some(ours), Some(theirs)] = maps[..] else {
        write(&lines)?;
        return Ok(clean);
    };
    // Lines can merge into something that is no map any more.
    let broken = map_text(&lines).is_none();
    if clean && !broken {
        write(&lines)?;
        return Ok(true);
    }
    let conflicts = match cf_formats::merge_maps(base, ours, theirs, Sides::GIT) {
        Ok(m) if m.conflicts.is_empty() && map_text(m.text.as_bytes()).is_some() => {
            write(m.text.as_bytes())?;
            return Ok(true);
        }
        Ok(m) => m.conflicts,
        Err(e) => vec![e.to_string()],
    };
    for c in conflicts {
        eprintln!("cfdiff: {path}: {}", crate::render::shown(&c));
    }
    if clean {
        eprintln!("cfdiff: {path}: the lines merged, but into a file that is not a map");
    }
    write(&lines)?;
    Ok(false)
}

/// The text of a map. Not one with conflict markers in it, which git makes
/// when it merges the bases of a merge.
fn map_text(bytes: &[u8]) -> Option<&str> {
    let marked = |l: &[u8]| l.starts_with(b"<<<<<<<") || l.starts_with(b">>>>>>>");
    if bytes.split(|b| *b == b'\n').any(marked) {
        return None;
    }
    crate::document(bytes).filter(|d| d.kind == cf_formats::FileKind::Map)?;
    std::str::from_utf8(bytes).ok()
}

/// Git's merge, with conflict markers, and whether it had no conflicts.
fn by_lines(sides: &[Vec<u8>], marker_size: u32) -> Result<(Vec<u8>, bool), String> {
    let dir = tempfile::tempdir().map_err(|e| format!("temporary directory: {e}"))?;
    for (name, bytes) in ["base", "ours", "theirs"].iter().zip(sides) {
        std::fs::write(dir.path().join(name), bytes).map_err(|e| format!("temporary file: {e}"))?;
    }
    let path = |name: &str| dir.path().join(name);
    // Run where git ran this, so that its merge.conflictStyle counts.
    let result = Command::new("git")
        .args(["merge-file", "-p", "-q"])
        .arg(format!("--marker-size={marker_size}"))
        .args(["-L", "ours", "-L", "base", "-L", "theirs"])
        .args([path("ours"), path("base"), path("theirs")])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("git: {e}"))?;
    match result.status.code() {
        // The number of conflicts.
        Some(n @ 0..=127) => Ok((result.stdout, n == 0)),
        _ => Err(format!(
            "git merge-file failed: {}",
            String::from_utf8_lossy(&result.stderr).trim()
        )),
    }
}
