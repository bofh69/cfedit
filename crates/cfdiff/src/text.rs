//! The line by line diff, made by git.

use crate::render::{Out, Style};
use std::io::Write;
use std::process::{Command, Stdio};

/// Writes git's diff of two texts, with these file names.
pub fn diff(out: &mut Out, old: &[u8], new: &[u8], from: &str, to: &str) -> Result<(), String> {
    if old == new {
        // An empty file was added or removed.
        return Ok(());
    }
    // Copies of what was read, outside the repository: its attributes and
    // filters do not apply to them, and the files may have been pipes.
    let dir = tempfile::tempdir().map_err(|e| format!("temporary directory: {e}"))?;
    for (name, bytes) in [("old", old), ("new", new)] {
        std::fs::File::create(dir.path().join(name))
            .and_then(|mut f| f.write_all(bytes))
            .map_err(|e| format!("temporary file: {e}"))?;
    }
    let result = Command::new("git")
        // Line endings are compared as they are.
        .args(["-c", "core.autocrlf=false", "-c", "core.safecrlf=false"])
        .args(["diff", "--no-index", "--no-ext-diff", "--no-textconv"])
        .args(["--no-color", "--", "old", "new"])
        .current_dir(dir.path())
        // Set for a driver; the temporary directory is in no repository.
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_PREFIX")
        .env_remove("GIT_EXTERNAL_DIFF")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("git: {e}"))?;
    // 1: they differ.
    if result.status.code() != Some(1) {
        return Err(format!(
            "git diff failed: {}",
            String::from_utf8_lossy(&result.stderr).trim()
        ));
    }
    let mut in_hunk = false;
    for line in result.stdout.split_inclusive(|&b| b == b'\n') {
        let line = line.strip_suffix(b"\n").unwrap_or(line);
        if line.starts_with(b"@@ ") {
            if !in_hunk {
                out.title(&format!("--- {from}"));
                out.title(&format!("+++ {to}"));
            }
            in_hunk = true;
            out.line(Style::Place, line);
        } else if in_hunk {
            let style = match line.first() {
                Some(b'+') => Style::Added,
                Some(b'-') => Style::Removed,
                _ => Style::Plain,
            };
            out.line(style, line);
        } else if line.starts_with(b"Binary files ") {
            out.line(
                Style::Plain,
                format!("Binary files {from} and {to} differ").as_bytes(),
            );
        }
    }
    Ok(())
}
