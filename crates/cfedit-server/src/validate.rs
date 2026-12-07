//! Checks of a saved version: `cf-formats`' checks per kind, asked about
//! the branch heads together with the user's own open copies (an arch, an
//! image or a map in a copy counts as existing), and Python compiled by
//! the interpreter.

use crate::api::AppState;
use crate::archindex::{ArchIndex, add_arches, face_of_png};
use cf_formats::check::{Names, Problem, check_file};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::sync::Arc;

/// What the user's other open copies define.
#[derive(Default)]
pub struct Own {
    /// Arch name to the copy (`arch/…`) that defines it.
    arches: BTreeMap<String, String>,
    /// The `.arc` files the user has copies of: what git says they define
    /// no longer counts.
    arc_files: BTreeSet<String>,
    faces: BTreeSet<String>,
    /// Every path the user has a copy of (new maps).
    files: BTreeSet<String>,
}

impl Own {
    /// Adds a copy at `path` with `bytes`.
    pub fn add(&mut self, path: &str, bytes: &[u8]) {
        self.files.insert(path.to_string());
        if path.ends_with(".arc") {
            self.arc_files.insert(path.to_string());
            if let Ok(text) = std::str::from_utf8(bytes) {
                for name in add_arches(text, &mut BTreeMap::new()) {
                    self.arches.insert(name, path.to_string());
                }
            }
        } else if let Some((face, _)) = face_of_png(path) {
            self.faces.insert(face);
        }
    }
}

/// The names a check looks things up in.
pub struct RepoNames {
    pub index: Option<Arc<ArchIndex>>,
    /// The arch repository's mount, for the paths of arch files.
    pub arch_mount: String,
    /// Every file in the map's repository, with its mount (`maps/…`).
    pub maps: Option<HashSet<String>>,
    pub own: Own,
}

impl Names for RepoNames {
    fn arch(&self, name: &str) -> bool {
        self.own.arches.contains_key(name)
            || self
                .index
                .as_ref()
                .is_none_or(|i| i.arches.contains_key(name))
    }

    fn arch_type(&self, name: &str) -> Option<i64> {
        self.index.as_ref()?.arches.get(name)?.kind
    }

    fn arch_file(&self, name: &str) -> Option<String> {
        if let Some(p) = self.own.arches.get(name) {
            return Some(p.clone());
        }
        let file = format!(
            "{}/{}",
            self.arch_mount,
            self.index.as_ref()?.sources.get(name)?
        );
        // The user's copy of that file no longer defines it.
        (!self.own.arc_files.contains(&file)).then_some(file)
    }

    fn face(&self, name: &str) -> bool {
        self.own.faces.contains(name)
            || self
                .index
                .as_ref()
                .is_none_or(|i| i.faces.contains_key(name))
    }

    fn animation(&self, name: &str) -> bool {
        self.index
            .as_ref()
            .is_none_or(|i| i.animations.contains_key(name))
    }

    fn treasure(&self, name: &str) -> bool {
        self.index
            .as_ref()
            .is_none_or(|i| i.treasures.contains_key(name))
    }

    fn map(&self, path: &str) -> Option<bool> {
        if self.own.files.contains(path) {
            return Some(true);
        }
        Some(self.maps.as_ref()?.contains(path))
    }
}

/// The names to check a copy of `path` with: the arch index, the files of
/// the map repository (for maps), and the user's other open copies.
pub async fn names_for(state: &AppState, owner: i64, copy: i64, path: &str) -> RepoNames {
    let index = crate::api::arch_index(state).await.ok();
    let arch_mount = state
        .repositories
        .iter()
        .find(|r| r.arches)
        .map_or_else(|| "arch".to_string(), |r| r.mount.clone());
    let mount = path.split('/').next().unwrap_or_default();
    let mut maps = None;
    if path.ends_with(".arc") || path.ends_with(".png") || path.ends_with(".face") {
        // Not a map: no exits to look up.
    } else if let Some(repo) = state.repositories.iter().find(|r| r.mount == mount)
        && let Ok(head) = repo.head().await
        && let Ok(files) = repo.list_tree(&head).await
    {
        maps = Some(files.into_iter().map(|f| format!("{mount}/{f}")).collect());
    }
    let mut own = Own::default();
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT c.path, v.blob_sha256 FROM copy c JOIN copy_version v ON v.copy_id = c.id
         WHERE c.owner_id = ? AND c.state = 'open' AND c.id != ?
           AND v.number = (SELECT MAX(number) FROM copy_version WHERE copy_id = c.id)",
    )
    .bind(owner)
    .bind(copy)
    .fetch_all(&state.store.pool)
    .await
    .unwrap_or_default();
    for (p, sha) in rows {
        // Only arch files are read; other copies count by their path.
        let bytes = if p.ends_with(".arc") {
            state.store.get_blob(&sha).await.unwrap_or_default()
        } else {
            Vec::new()
        };
        own.add(&p, &bytes);
    }
    RepoNames {
        index,
        arch_mount,
        maps,
        own,
    }
}

/// Compiles Python source, reporting the first syntax error.
const COMPILE: &str = r#"
import json, sys
src = sys.stdin.buffer.read()
try:
    compile(src, sys.argv[1], "exec")
except SyntaxError as e:
    print(json.dumps({"line": e.lineno, "message": e.msg}))
except ValueError as e:
    print(json.dumps({"line": None, "message": str(e)}))
"#;

/// Whether Python source compiles, as `python3` says. When it cannot be
/// run, nothing is reported.
pub async fn check_python(path: &str, bytes: &[u8]) -> Vec<Problem> {
    use tokio::io::AsyncWriteExt;
    let child = tokio::process::Command::new("python3")
        .args(["-I", "-c", COMPILE, path])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) => {
            tracing::warn!("python3 cannot be run to check {path}: {e}");
            return Vec::new();
        }
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(bytes).await;
    }
    let out =
        match tokio::time::timeout(std::time::Duration::from_secs(10), child.wait_with_output())
            .await
        {
            Ok(Ok(out)) => out,
            _ => {
                tracing::warn!("python3 did not finish checking {path}");
                return Vec::new();
            }
        };
    #[derive(serde::Deserialize)]
    struct Found {
        line: Option<usize>,
        message: String,
    }
    match serde_json::from_slice::<Found>(&out.stdout) {
        Ok(f) => vec![Problem::error(
            f.line,
            format!("Python cannot compile it: {}.", f.message),
        )],
        Err(_) => Vec::new(),
    }
}

/// Every problem in a version of the file at `path`.
pub async fn check(
    state: &AppState,
    owner: i64,
    copy: i64,
    path: &str,
    bytes: &[u8],
) -> Vec<Problem> {
    if path.ends_with(".py") {
        return check_python(path, bytes).await;
    }
    let names = names_for(state, owner, copy, path).await;
    let path = path.to_string();
    let bytes = bytes.to_vec();
    let mut problems = tokio::task::spawn_blocking(move || check_file(&path, &bytes, &names))
        .await
        .unwrap_or_default();
    // In file order; those about the whole file first.
    problems.sort_by_key(|p| p.line);
    problems
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn compiles_python() {
        if tokio::process::Command::new("python3")
            .arg("-V")
            .output()
            .await
            .is_err()
        {
            return;
        }
        assert!(check_python("a.py", b"import os\nx = 1\n").await.is_empty());
        let p = check_python("a.py", b"x = 1\ndef f(:\n  pass\n").await;
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].line, Some(2));
        assert!(p[0].message.starts_with("Python cannot compile it: "));
    }

    /// With `CF_MAPS_DIR` and `CF_ARCH_DIR` set: the checks over both
    /// repositories find only what is known to be there.
    #[test]
    fn checks_both_repositories() {
        let (Ok(maps), Ok(arch)) = (std::env::var("CF_MAPS_DIR"), std::env::var("CF_ARCH_DIR"))
        else {
            return;
        };
        let walk = |root: &str| -> Vec<String> {
            let mut out = Vec::new();
            let mut stack = vec![std::path::PathBuf::from(root)];
            while let Some(d) = stack.pop() {
                for e in std::fs::read_dir(&d).unwrap().flatten() {
                    let p = e.path();
                    if p.file_name().is_some_and(|n| n == ".git") {
                        continue;
                    }
                    if p.is_dir() {
                        stack.push(p);
                    } else {
                        out.push(p.strip_prefix(root).unwrap().to_string_lossy().into_owned());
                    }
                }
            }
            out
        };
        let arch_files = walk(&arch);
        let mut index = ArchIndex {
            faces: crate::archindex::faces_from_files(&arch_files),
            ..Default::default()
        };
        for f in &arch_files {
            let Ok(text) = std::fs::read_to_string(format!("{arch}/{f}")) else {
                continue;
            };
            if f.ends_with(".arc") {
                for name in add_arches(&text, &mut index.arches) {
                    index.sources.insert(name, f.clone());
                }
            } else if f.ends_with(".trs") {
                crate::archindex::add_treasure_file(f, &text, &mut index.treasures);
            } else if f.ends_with(".face") {
                crate::archindex::add_face_file(
                    f,
                    &text,
                    &mut index.animations,
                    &mut index.smooth_faces,
                    &mut index.frames,
                );
            }
        }
        let map_files = walk(&maps);
        let names = RepoNames {
            index: Some(Arc::new(index)),
            arch_mount: "arch".into(),
            maps: Some(map_files.iter().map(|f| format!("maps/{f}")).collect()),
            own: Own::default(),
        };
        let mut counts: BTreeMap<String, usize> = BTreeMap::new();
        for (mount, root, files) in [("maps", &maps, &map_files), ("arch", &arch, &arch_files)] {
            for f in files {
                let path = format!("{mount}/{f}");
                if path.ends_with(".py") {
                    continue;
                }
                let bytes = std::fs::read(format!("{root}/{f}")).unwrap();
                if !path.ends_with(".png") && std::str::from_utf8(&bytes).is_err() {
                    continue;
                }
                for p in check_file(&path, &bytes, &names) {
                    let what = p
                        .message
                        .split_whitespace()
                        .map(|w| {
                            if w.chars()
                                .any(|c| c.is_ascii_digit() || c == '/' || c == '_')
                            {
                                "…"
                            } else {
                                w
                            }
                        })
                        .collect::<Vec<_>>()
                        .join(" ");
                    *counts
                        .entry(format!(
                            "{:?} {}: {what}",
                            p.level,
                            path.rsplit('.').next().unwrap_or("")
                        ))
                        .or_default() += 1;
                }
            }
        }
        for (k, n) in &counts {
            println!("{n:6} {k}");
        }
    }
}
