//! Parses every map and arch file in the upstream trees and checks that
//! serialising gives back the exact bytes.
//!
//! Set `CF_MAPS_DIR` and/or `CF_ARCH_DIR` to checkouts of crossfire-maps and
//! crossfire-arch. Without them the test only reports that it was skipped.

use std::path::{Path, PathBuf};

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let p = e.path();
        if p.file_name().is_some_and(|n| n == ".git") {
            continue;
        }
        if p.is_dir() {
            walk(&p, out);
        } else {
            out.push(p);
        }
    }
}

fn check_tree(var: &str, want_arc_only: bool) {
    let Ok(dir) = std::env::var(var) else {
        eprintln!("{var} not set; skipping");
        return;
    };
    let mut files = Vec::new();
    walk(Path::new(&dir), &mut files);
    assert!(!files.is_empty(), "{var}={dir} has no files");
    let (mut parsed, mut failures) = (0usize, Vec::new());
    for f in files {
        if want_arc_only && f.extension().is_none_or(|e| e != "arc") {
            continue;
        }
        let Ok(bytes) = std::fs::read(&f) else {
            continue;
        };
        // Maps and arches are text; skip images, sounds and other binaries.
        let Ok(text) = String::from_utf8(bytes) else {
            continue;
        };
        if !want_arc_only && !text.starts_with("arch map") {
            continue;
        }
        let result = if want_arc_only {
            cf_formats::parse_as(&text, cf_formats::FileKind::Arch).map(Some)
        } else {
            cf_formats::parse(&text)
        };
        match result {
            Ok(Some(doc)) => {
                parsed += 1;
                if doc.to_text() != text {
                    failures.push(format!("{}: round trip differs", f.display()));
                }
            }
            Ok(None) => failures.push(format!("{}: not recognised", f.display())),
            Err(e) => failures.push(format!("{}: {e}", f.display())),
        }
    }
    eprintln!("{var}: {parsed} files round-tripped");
    assert!(
        failures.is_empty(),
        "{} failures:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn maps_round_trip() {
    check_tree("CF_MAPS_DIR", false);
}

#[test]
fn arches_round_trip() {
    check_tree("CF_ARCH_DIR", true);
}
