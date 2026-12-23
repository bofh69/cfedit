//! Runs the binary: on two files, with the arguments git gives a diff
//! driver, and through real `git diff`.

use std::path::Path;
use std::process::{Command, Output};
use tempfile::TempDir;

const BIN: &str = env!("CARGO_BIN_EXE_cfdiff");

const MAP: &str = "arch map\nname Cave\nwidth 3\nheight 3\nmsg\nOne\nTwo\nThree\nendmsg\nend\n\
    arch floor\nx 1\ny 1\nend\n\
    arch orc\nx 1\ny 1\nhp 5\nend\n\
    arch wall\nx 2\ny 0\nend\n";

const ARC: &str = "Object orc\nhp 5\nend\nObject troll\nhp 50\nend\n";

fn command(dir: &Path, program: &str) -> Command {
    let mut c = Command::new(program);
    c.current_dir(dir)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_SYSTEM", "/dev/null")
        // The tests may themselves run under git (a hook).
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .env_remove("GIT_DIFF_PATH_COUNTER")
        .env_remove("NO_COLOR");
    c
}

fn text(o: &Output) -> String {
    assert!(
        o.stderr.is_empty(),
        "{}",
        String::from_utf8_lossy(&o.stderr)
    );
    String::from_utf8(o.stdout.clone()).unwrap()
}

fn cfdiff(dir: &Path, args: &[&str]) -> (String, i32) {
    let o = command(dir, BIN).args(args).output().unwrap();
    (text(&o), o.status.code().unwrap())
}

fn write(dir: &Path, name: &str, content: impl AsRef<[u8]>) {
    std::fs::write(dir.join(name), content).unwrap();
}

/// A directory with these two files, `old` and `new`.
fn two(old: impl AsRef<[u8]>, new: impl AsRef<[u8]>) -> TempDir {
    let d = tempfile::tempdir().unwrap();
    write(d.path(), "old", old);
    write(d.path(), "new", new);
    d
}

#[test]
fn two_maps() {
    let new = MAP
        .replace("name Cave", "name Den")
        .replace("Two", "2")
        .replace(
            "hp 5\nend\n",
            "hp 7\nend\narch chest\nx 1\ny 1\nvalue 3\narch gem\nend\nend\n",
        )
        .replace("arch wall\nx 2\ny 0\nend\n", "");
    let d = two(MAP, new);
    let (out, code) = cfdiff(d.path(), &["old", "new"]);
    assert_eq!(code, 1);
    assert_eq!(
        out,
        "\
diff old new
Map header
  msg:
      (1 line the same)
    - Two
    + 2
      (1 line the same)
  name: Cave → Den
2 tiles changed
  Tile 2, 0
    - removed wall
  Tile 1, 1
    ~ changed orc
        hp: 5 → 7
    + added chest
        value: 3
        In its inventory:
          + added gem
"
    );
}

#[test]
fn same_files_and_trouble() {
    let d = two(MAP, MAP);
    assert_eq!(cfdiff(d.path(), &["old", "new"]), (String::new(), 0));
    for args in [
        &["old", "missing"][..],
        &["old"],
        &["--no-such", "old", "new"],
        &[],
    ] {
        let o = command(d.path(), BIN).args(args).output().unwrap();
        assert_eq!(o.status.code(), Some(2), "{args:?}");
        assert!(o.stdout.is_empty() && !o.stderr.is_empty(), "{args:?}");
    }
}

#[test]
fn colour_and_changed_lines_when_asked() {
    let d = two(ARC, ARC.replace("hp 50", "hp 60"));
    let (out, _) = cfdiff(d.path(), &["old", "new"]);
    assert!(!out.contains('\x1b') && !out.contains("@@"), "{out}");
    let (out, _) = cfdiff(d.path(), &["--color=always", "--text", "old", "new"]);
    assert!(out.contains("\x1b[33m  ~ changed troll\x1b[m\n"), "{out}");
    assert!(out.contains("\x1b[31m-hp 50\x1b[m\n"), "{out}");
}

#[test]
fn attributes_added_and_removed_can_be_told_apart() {
    let d = two(ARC, ARC.replace("hp 50", "sp 9"));
    let (out, _) = cfdiff(d.path(), &["old", "new"]);
    assert!(
        out.contains("hp: 50 → (none)\n      sp: (none) → 9\n"),
        "{out}"
    );
}

#[test]
fn comments_are_listed_where_they_are() {
    let old = MAP.replace("hp 5\n", "# weak\nhp 5\n");
    let new = MAP
        .replace("name Cave", "# dark\nname Cave")
        .replace("hp 5\n", "# strong\nhp 5\n")
        .replace("arch wall", "# north\narch wall");
    let d = two(old, new);
    assert_eq!(
        cfdiff(d.path(), &["old", "new"]).0,
        "\
diff old new
Comments outside objects
  + # north
Map header
  + # dark
1 tile changed
  Tile 1, 1
    ~ changed orc
        - # weak
        + # strong
"
    );
}

#[test]
fn control_characters_are_escaped() {
    let d = two(ARC, ARC.replace("hp 50", "name \x1b[2Jx \nhp 50"));
    let (out, _) = cfdiff(d.path(), &["old", "new"]);
    assert!(out.contains(r#"name: (none) → "\u{1b}[2Jx ""#), "{out}");
}

#[test]
fn changes_the_structure_does_not_show_are_shown_as_lines() {
    let d = two(MAP, MAP.replace("hp 5\n", "hp 7\nhp 8\n"));
    let (out, code) = cfdiff(d.path(), &["old", "new"]);
    assert_eq!(code, 1);
    assert!(out.contains("hp: 5 → 7"), "{out}");
    assert!(
        out.contains("not all of these changes are listed above"),
        "{out}"
    );
    assert!(out.contains("\n+hp 8\n"), "{out}");
    // Nothing at all to list.
    let d = two(ARC, format!("{ARC}\n"));
    let (out, _) = cfdiff(d.path(), &["old", "new"]);
    assert!(
        out.starts_with("diff old new\n--- old\n+++ new\n@@"),
        "{out}"
    );
    assert!(out.contains("\n+\n"), "{out}");
}

#[test]
fn other_files_are_compared_line_by_line() {
    let treasure = "treasureone gems\narch gem\nnrof 3\nend\nend\n";
    for (old, new, line) in [
        ("Hello\n".to_string(), "Bye\n".to_string(), "+Bye"),
        // A side that does not parse, or is of the other kind.
        (MAP.into(), MAP.replace("hp 5\nend\n", "hp 6\n"), "+hp 6"),
        (MAP.into(), ARC.into(), "+Object troll"),
        // Objects, but no map.
        (
            treasure.into(),
            treasure.replace("nrof 3", "nrof 4"),
            "+nrof 4",
        ),
        // Only the line endings.
        (MAP.into(), MAP.replace('\n', "\r\n"), "+arch orc\r"),
        ("a".into(), "a\n".into(), "\\ No newline at end of file"),
    ] {
        let d = two(old, new);
        let (out, code) = cfdiff(d.path(), &["old", "new"]);
        assert_eq!(code, 1);
        assert!(out.contains(&format!("\n{line}\n")), "{line}: {out}");
    }
    let d = two(b"\0\x01", b"\0\x02");
    let (out, code) = cfdiff(d.path(), &["old", "new"]);
    assert_eq!(code, 1);
    assert!(out.contains("Binary files old and new differ"), "{out}");
    // Not UTF-8, so not parsed: git passes the bytes on.
    let d = two(MAP, [MAP.as_bytes(), b"arch \xe5\nend\n"].concat());
    let o = command(d.path(), BIN)
        .args(["old", "new"])
        .output()
        .unwrap();
    assert!(o.stdout.windows(7).any(|w| w == b"+arch \xe5"));
}

#[test]
fn driver_arguments() {
    let d = two(MAP, MAP.replace("hp 5", "hp 7"));
    let hex = "0123456789012345678901234567890123456789";
    let (out, code) = cfdiff(
        d.path(),
        &["maps/cave", "old", hex, "100644", "new", hex, "100755"],
    );
    // Git takes any other status as a crash.
    assert_eq!(code, 0);
    assert!(
        out.starts_with(
            "diff a/maps/cave b/maps/cave\nold mode 100644\nnew mode 100755\n1 tile changed\n"
        ),
        "{out}"
    );
    let (out, code) = cfdiff(
        d.path(),
        &["maps/cave", "/dev/null", ".", ".", "new", hex, "100644"],
    );
    assert_eq!(code, 0);
    assert!(
        out.contains("\nnew file mode 100644\nMap header\n"),
        "{out}"
    );
    assert!(out.contains("    + added orc\n        hp: 7\n"), "{out}");
    let (out, code) = cfdiff(
        d.path(),
        &["maps/cave", "old", hex, "100644", "/dev/null", ".", "."],
    );
    assert_eq!(code, 0);
    assert!(out.contains("\ndeleted file mode 100644\n"), "{out}");
    assert!(out.contains("    - removed orc\n        hp: 5\n"), "{out}");
    // A rename: the new path, and git's description.
    let notes = "similarity index 90%\nrename from maps/cave\nrename to maps/den\nindex 1..2\n";
    let (out, code) = cfdiff(
        d.path(),
        &[
            "maps/cave",
            "old",
            hex,
            "100644",
            "new",
            hex,
            "100644",
            "maps/den",
            notes,
        ],
    );
    assert_eq!(code, 0);
    assert!(
        out.starts_with(
            "diff a/maps/cave b/maps/den\nsimilarity index 90%\nrename from maps/cave\n\
             rename to maps/den\n1 tile changed\n"
        ),
        "{out}"
    );
    // An empty file that was added has no lines to show.
    write(d.path(), "new", "");
    let (out, code) = cfdiff(
        d.path(),
        &["x", "/dev/null", ".", ".", "new", hex, "100644"],
    );
    assert_eq!(
        (out.as_str(), code),
        ("diff a/x b/x\nnew file mode 100644\n", 0)
    );
}

struct Repo(TempDir);

impl Repo {
    fn new() -> Repo {
        let r = Repo(tempfile::tempdir().unwrap());
        r.git(&["init", "-q", "-b", "main"]);
        r.git(&["config", "user.name", "Test"]);
        r.git(&["config", "user.email", "test@example.org"]);
        r.git(&["config", "diff.crossfire.command", &format!("'{BIN}'")]);
        write(r.path(), ".git/info/attributes", "* diff=crossfire\n");
        r
    }

    fn path(&self) -> &Path {
        self.0.path()
    }

    fn git(&self, args: &[&str]) -> String {
        let o = command(self.path(), "git").args(args).output().unwrap();
        assert!(o.status.success(), "git {args:?}: {o:?}");
        text(&o)
    }

    fn commit(&self) {
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", "x"]);
    }
}

#[test]
fn through_git_diff() {
    let r = Repo::new();
    write(r.path(), "cave map", MAP);
    write(r.path(), "monsters.arc", ARC);
    write(r.path(), "gone", MAP);
    write(r.path(), "README", "Hello\n");
    r.commit();
    write(r.path(), "cave map", MAP.replace("hp 5", "hp 7"));
    write(r.path(), "monsters.arc", ARC.replace("hp 50", "hp 60"));
    std::fs::remove_file(r.path().join("gone")).unwrap();
    write(r.path(), "README", "Bye\n");
    write(r.path(), "fresh.arc", ARC);
    r.git(&["add", "-N", "fresh.arc"]);

    // Every path is shown: no call failed, which would end the diff.
    let check = |out: &str| {
        for part in [
            "diff a/README b/README\n--- a/README\n+++ b/README\n@@ -1 +1 @@\n-Hello\n+Bye\n",
            "diff a/cave map b/cave map\n1 tile changed\n  Tile 1, 1\n    ~ changed orc\n        hp: 5 → 7\n",
            "diff a/fresh.arc b/fresh.arc\nnew file mode 100644\n2 arches changed\n  + added orc\n      hp: 5\n",
            "diff a/gone b/gone\ndeleted file mode 100644\nMap header\n",
            "diff a/monsters.arc b/monsters.arc\n1 arch changed\n  ~ changed troll\n      hp: 50 → 60\n",
        ] {
            assert!(out.contains(part), "{part}\nnot in\n{out}");
        }
        assert!(!out.contains('\x1b'), "{out}");
    };
    check(&r.git(&["diff"]));
    // From a subdirectory git gives paths from the top.
    std::fs::create_dir(r.path().join("sub")).unwrap();
    check(&r.git(&["-C", "sub", "diff"]));
    r.git(&["add", "-A"]);
    check(&r.git(&["diff", "--cached", "--no-renames"]));
    r.commit();
    check(&r.git(&["diff", "--no-renames", "HEAD~", "HEAD"]));
    check(&r.git(&["show", "--ext-diff", "--no-renames"]));
    // Colour as git is set up.
    r.git(&["config", "color.diff", "always"]);
    assert!(r.git(&["diff", "HEAD~"]).contains("\x1b[33m"));
}

#[test]
fn renames_and_conflicts_through_git_diff() {
    let r = Repo::new();
    // Big enough to be similar after the change.
    let big: String = (0..20)
        .map(|i| format!("arch wall\nx {i}\ny 2\nend\n"))
        .collect();
    let big = format!("{MAP}{big}");
    write(r.path(), "cave", &big);
    r.commit();
    std::fs::rename(r.path().join("cave"), r.path().join("den")).unwrap();
    write(r.path(), "den", big.replace("hp 5", "hp 7"));
    r.git(&["add", "-A"]);
    let out = r.git(&["diff", "--cached", "-M"]);
    assert!(
        out.starts_with("diff a/cave b/den\nsimilarity index "),
        "{out}"
    );
    assert!(
        out.contains("\nrename from cave\nrename to den\n1 tile changed\n"),
        "{out}"
    );
    r.commit();

    r.git(&["checkout", "-q", "-b", "other"]);
    write(r.path(), "den", big.replace("hp 5", "hp 8"));
    r.commit();
    r.git(&["checkout", "-q", "main"]);
    write(r.path(), "den", big.replace("hp 5", "hp 9"));
    r.commit();
    let merge = command(r.path(), "git")
        .args(["merge", "-q", "other"])
        .output()
        .unwrap();
    assert!(!merge.status.success());
    let out = r.git(&["diff", "--cached"]);
    assert_eq!(out, "* Unmerged path den\n");
}

/// Runs the merge driver on three texts. Returns what is left in ours, the
/// messages and the exit status.
fn merge(
    base: impl AsRef<[u8]>,
    ours: impl AsRef<[u8]>,
    theirs: impl AsRef<[u8]>,
) -> (String, String, i32) {
    let d = two(ours, theirs);
    write(d.path(), "base", base);
    let o = command(d.path(), BIN)
        .args(["--merge", "base", "old", "new", "9", "maps/cave"])
        .output()
        .unwrap();
    assert!(o.stdout.is_empty());
    (
        String::from_utf8_lossy(&std::fs::read(d.path().join("old")).unwrap()).into_owned(),
        String::from_utf8(o.stderr).unwrap(),
        o.status.code().unwrap(),
    )
}

#[test]
fn merge_of_neighbouring_lines_in_a_map() {
    // Next to each other: a conflict for git.
    let ours = MAP.replace("width 3", "width 4");
    let theirs = MAP.replace("height 3", "height 4");
    let both = ours.replace("height 3", "height 4");
    assert_eq!(merge(MAP, &ours, &theirs), (both, String::new(), 0));
    // The same in an arch file, which is only merged line by line.
    let ours = ARC.replace("hp 50", "hp 51");
    let theirs = ARC.replace("hp 50\n", "hp 50\nsp 1\n");
    let (out, err, code) = merge(ARC, ours, theirs);
    assert_eq!((err.as_str(), code), ("", 1));
    assert!(out.contains("<<<<<<<<< ours\nhp 51\n=========\n"), "{out}");
}

#[test]
fn merge_conflicts_are_marked_and_explained() {
    let (out, err, code) = merge(
        MAP,
        MAP.replace("hp 5", "hp 6"),
        MAP.replace("hp 5", "hp 7"),
    );
    assert_eq!(code, 1);
    assert_eq!(
        err,
        "cfdiff: maps/cave: orc at 1,1 was changed on both sides\n"
    );
    assert!(
        out.contains("<<<<<<<<< ours\nhp 6\n=========\nhp 7\n>>>>>>>>> theirs\n"),
        "{out}"
    );
    // Both added the file: there is no base.
    let (out, _, code) = merge("", MAP, MAP.replace("hp 5", "hp 7"));
    assert_eq!(code, 1);
    assert!(out.contains("<<<<<<<<< ours\n"), "{out}");
}

#[test]
fn merge_of_other_files_and_trouble() {
    let (base, ours, theirs) = ("a\nb\nc\nd\ne\n", "A\nb\nc\nd\ne\n", "a\nb\nc\nd\nE\n");
    assert_eq!(
        merge(base, ours, theirs),
        ("A\nb\nc\nd\nE\n".into(), String::new(), 0)
    );
    // Binary: ours stays.
    let (out, err, code) = merge(b"\0a", b"\0b", b"\0c");
    assert_eq!((out.as_str(), code), ("\0b", 1));
    assert!(err.contains("binary"), "{err}");
    // A failure is not a conflict.
    let d = two(MAP, MAP);
    for args in [
        &["--merge", "old", "new"][..],
        &["--merge", "missing", "old", "new"],
    ] {
        let o = command(d.path(), BIN).args(args).output().unwrap();
        assert_eq!(o.status.code(), Some(129), "{args:?}");
    }
}

#[test]
fn through_git_merge() {
    let r = Repo::new();
    r.git(&[
        "config",
        "merge.crossfire.driver",
        &format!("'{BIN}' --merge %O %A %B %L %P"),
    ]);
    write(r.path(), ".git/info/attributes", "* merge=crossfire\n");
    let name = "the cave's map";
    let try_merge = |ours: &str, theirs: &str| {
        write(r.path(), name, MAP);
        r.git(&["add", "-A"]);
        r.git(&["commit", "-q", "--allow-empty", "-m", "base"]);
        r.git(&["checkout", "-q", "-B", "other"]);
        write(r.path(), name, theirs);
        r.commit();
        r.git(&["checkout", "-q", "main"]);
        write(r.path(), name, ours);
        r.commit();
        let o = command(r.path(), "git")
            .args(["merge", "-q", "--no-edit", "other"])
            .output()
            .unwrap();
        let result = std::fs::read_to_string(r.path().join(name)).unwrap();
        (
            o.status.success(),
            result,
            String::from_utf8(o.stderr).unwrap(),
        )
    };
    let ours = MAP.replace("width 3", "width 4");
    let theirs = MAP.replace("height 3", "height 4");
    let (ok, result, _) = try_merge(&ours, &theirs);
    assert!(ok);
    assert_eq!(result, ours.replace("height 3", "height 4"));
    assert_eq!(r.git(&["status", "--porcelain"]), "");

    let (ok, result, err) = try_merge(&MAP.replace("hp 5", "hp 6"), &MAP.replace("hp 5", "hp 7"));
    assert!(!ok);
    assert!(result.contains("<<<<<<< ours\nhp 6\n"), "{result}");
    assert!(
        err.contains("cfdiff: the cave's map: orc at 1,1 was changed"),
        "{err}"
    );
    assert!(r.git(&["status", "--porcelain"]).starts_with("UU "));
}
