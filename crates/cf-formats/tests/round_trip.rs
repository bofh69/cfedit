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

/// Every text file in a tree, by path relative to it.
fn texts(var: &str) -> Option<Vec<(String, String)>> {
    let Ok(dir) = std::env::var(var) else {
        eprintln!("{var} not set; skipping");
        return None;
    };
    let mut files = Vec::new();
    walk(Path::new(&dir), &mut files);
    Some(
        files
            .into_iter()
            .filter_map(|f| {
                let text = String::from_utf8(std::fs::read(&f).ok()?).ok()?;
                let rel = f.strip_prefix(&dir).ok()?.to_string_lossy().into_owned();
                Some((rel, text))
            })
            .collect(),
    )
}

/// Treasure lists, quests, scenes, licences and dialogues in both trees.
#[test]
fn content_files_round_trip() {
    use cf_formats::{
        anim::AnimFile, dialogue::Dialogue, licence, quests::QuestFile, treasure::TreasureFile,
    };
    let mut failures = Vec::new();
    let mut counts = std::collections::BTreeMap::<&str, usize>::new();
    for (var, tree) in [("CF_MAPS_DIR", "maps"), ("CF_ARCH_DIR", "arch")] {
        let Some(files) = texts(var) else { continue };
        let images: Vec<&str> = files
            .iter()
            .map(|(p, _)| p.as_str())
            .filter(|p| p.ends_with(".png"))
            .collect();
        for (rel, text) in &files {
            let back = if rel.ends_with(".trs") {
                *counts.entry("treasure").or_default() += 1;
                TreasureFile::parse(text).map(|f| f.to_text())
            } else if rel.ends_with(".quests") {
                *counts.entry("quests").or_default() += 1;
                QuestFile::parse(text).map(|f| f.to_text())
            } else if rel.ends_with(".LICENSE") {
                *counts.entry("licence").or_default() += 1;
                let f = licence::LicenceFile::parse(text);
                if !f.malformed().is_empty() {
                    failures.push(format!("{tree}/{rel}: lines CRE cannot read"));
                }
                // Licences in the arch tree (images live there; the PNGs
                // of the other tree are not checked).
                if tree == "arch"
                    && files.iter().any(|(p, _)| p.ends_with(".png"))
                    && !images.iter().any(|i| licence::covers(rel, i))
                {
                    failures.push(format!("{tree}/{rel}: covers no image"));
                }
                Ok(f.to_text())
            } else if tree == "maps" && rel.ends_with(".msg") {
                *counts.entry("dialogue").or_default() += 1;
                match Dialogue::parse(text) {
                    Err(e) => failures.push(format!("{tree}/{rel}: {e}")),
                    Ok(d) => {
                        for p in d.problems {
                            // A known mistake in the maps.
                            if rel.ends_with("zel/zel.msg")
                                && p.contains("`pre` is not a list of lists")
                            {
                                continue;
                            }
                            failures.push(format!("{tree}/{rel}: {p}"));
                        }
                    }
                }
                continue;
            } else if tree == "maps"
                && (rel.ends_with(".animation")
                    || rel.ends_with(".anim")
                    || text
                        .lines()
                        .find(|l| !l.starts_with('#') && !l.trim().is_empty())
                        .is_some_and(|l| l.starts_with("[Config]")))
            {
                *counts.entry("scene").or_default() += 1;
                let f = AnimFile::parse(text);
                if f.config().is_none() {
                    failures.push(format!("{tree}/{rel}: no [Config] first"));
                }
                Ok(f.to_text())
            } else {
                continue;
            };
            match back {
                Ok(t) if t == *text => {}
                Ok(_) => failures.push(format!("{tree}/{rel}: round trip differs")),
                Err(e) => failures.push(format!("{tree}/{rel}: {e}")),
            }
        }
    }
    eprintln!("content files read: {counts:?}");
    assert!(
        failures.is_empty(),
        "{} failures:\n{}",
        failures.len(),
        failures.join("\n")
    );
}
