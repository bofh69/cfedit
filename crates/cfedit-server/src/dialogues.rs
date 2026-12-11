//! An index of what uses each NPC dialogue (`.msg` under `maps/`), for the
//! dialogue editor: map objects holding the `npc_dialog` event (or another
//! event that runs `npc_dialog.py`) whose `name` is the dialogue's path,
//! and dialogues whose rules `include` it.
//!
//! The server's `npc_dialog.py` reads a map event's path from the maps'
//! root, with or without a leading `/`; an `include` is read from the
//! including file's directory unless it starts with `/`.

use crate::access::Permission;
use crate::api::{ApiResult, SharedState};
use crate::auth::CurrentUser;
use axum::{Json, extract::State};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;

/// Something that uses a dialogue.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DialogueRef {
    /// The file it is in (`maps/…`).
    pub file: String,
    /// `map` or `dialogue`.
    pub kind: &'static str,
    /// Where in the file: `x, y` on a map, `rule N (…)` in a dialogue.
    pub at: String,
    /// What it is, in words.
    pub what: String,
}

type Refs = Vec<(String, DialogueRef)>;

/// A path under `maps/` from parts, with `.` and `..` worked out; `None`
/// when it would leave the maps.
fn under_maps<'a>(mut out: Vec<&'a str>, rel: &'a str) -> Option<String> {
    for p in rel.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                out.pop()?;
            }
            p => out.push(p),
        }
    }
    (!out.is_empty()).then(|| format!("maps/{}", out.join("/")))
}

/// The dialogue a map event names, from the maps' root.
fn event_file(name: &str) -> Option<String> {
    let name = name.trim();
    if name.is_empty() || name == "npc_dialog" {
        // No path: the dialogue is in the NPC's own `msg`.
        return None;
    }
    under_maps(Vec::new(), name.trim_start_matches('/'))
}

/// The dialogue an `include` in `from` (`maps/…`) names.
fn include_file(from: &str, include: &str) -> Option<String> {
    let include = include.trim();
    if let Some(abs) = include.strip_prefix('/') {
        return under_maps(Vec::new(), abs);
    }
    let rel = from.strip_prefix("maps/")?;
    let mut dir: Vec<&str> = rel.split('/').collect();
    dir.pop();
    under_maps(dir, include)
}

/// Map objects that hold an `npc_dialog` event naming a dialogue file.
pub fn map_refs(path: &str, text: &str) -> Refs {
    let mut out = Vec::new();
    let Ok(Some(doc)) = cf_formats::parse(text) else {
        return out;
    };
    fn attr<'a>(o: &'a cf_formats::Object, key: &str) -> Option<&'a str> {
        o.body.iter().find_map(|f| match f {
            cf_formats::Field::Attr { key: k, value, .. } if k == key => {
                Some(value.as_deref().unwrap_or(""))
            }
            _ => None,
        })
    }
    fn walk(o: &cf_formats::Object, holder: Option<&str>, at: &str, path: &str, out: &mut Refs) {
        let named = attr(o, "name").map(|n| format!("{n} ({})", o.name));
        let me = named.as_deref().unwrap_or(&o.name);
        let runs_dialog = o.name == "npc_dialog"
            || attr(o, "slaying").is_some_and(|s| s.trim().ends_with("dialog/npc_dialog.py"));
        if runs_dialog
            && let Some(holder) = holder
            && let Some(file) = attr(o, "name").and_then(event_file)
        {
            out.push((
                file,
                DialogueRef {
                    file: path.to_string(),
                    kind: "map",
                    at: at.to_string(),
                    what: format!("{holder} speaks it"),
                },
            ));
        }
        for f in &o.body {
            if let cf_formats::Field::Inventory(inner) = f {
                walk(inner, Some(me), at, path, out);
            }
        }
    }
    for (k, o) in doc.objects().enumerate() {
        // The header object is the map itself.
        if k == 0 && o.name == "map" {
            continue;
        }
        let at = format!(
            "{}, {}",
            attr(o, "x").unwrap_or("0"),
            attr(o, "y").unwrap_or("0")
        );
        walk(o, None, &at, path, &mut out);
    }
    out
}

/// Dialogue rules that include other dialogues.
pub fn include_refs(path: &str, text: &str) -> Refs {
    let mut out = Vec::new();
    let Ok(d) = cf_formats::dialogue::Dialogue::parse(text) else {
        return out;
    };
    for (i, rule) in d.rules.iter().enumerate() {
        let conditional = if rule.pre.is_empty() {
            ""
        } else {
            " when its conditions hold"
        };
        for inc in &rule.include {
            let Some(file) = include_file(path, inc) else {
                continue;
            };
            out.push((
                file,
                DialogueRef {
                    file: path.to_string(),
                    kind: "dialogue",
                    at: format!("rule {}", i + 1),
                    what: format!("includes it{conditional}"),
                },
            ));
        }
    }
    out
}

/// What uses each dialogue, rebuilt when a repository's HEAD moves.
pub type DialogueRefCache =
    tokio::sync::Mutex<Option<(String, Arc<BTreeMap<String, Vec<DialogueRef>>>)>>;

async fn all_refs(state: &SharedState) -> ApiResult<Arc<BTreeMap<String, Vec<DialogueRef>>>> {
    let heads = crate::quests::heads(state).await?;
    let mut cached = state.dialogue_refs.lock().await;
    if let Some((k, r)) = cached.as_ref()
        && *k == heads
    {
        return Ok(r.clone());
    }
    let mut refs: BTreeMap<String, Vec<DialogueRef>> = BTreeMap::new();
    for repo in &state.repositories {
        let head = repo.head().await?;
        let wanted: Vec<String> = repo
            .grep_files(&head, &["npc_dialog", "\"include\""])
            .await?
            .into_iter()
            .filter(|rel| !rel.ends_with(".py"))
            .collect();
        let contents = repo.read_many(&head, &wanted).await?;
        for (rel, bytes) in wanted.iter().zip(contents) {
            let Some(text) = bytes.and_then(|b| String::from_utf8(b).ok()) else {
                continue;
            };
            let path = format!("{}/{rel}", repo.mount);
            let found = if rel.ends_with(".msg") {
                include_refs(&path, &text)
            } else if text.starts_with("arch map") {
                map_refs(&path, &text)
            } else {
                continue;
            };
            for (dialogue, r) in found {
                refs.entry(dialogue).or_default().push(r);
            }
        }
    }
    let refs = Arc::new(refs);
    *cached = Some((heads, refs.clone()));
    Ok(refs)
}

/// What uses each dialogue, from files the user may read.
pub async fn dialogue_refs(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<BTreeMap<String, Vec<DialogueRef>>>> {
    let access = user.access(&state).await?;
    let all = all_refs(&state).await?;
    Ok(Json(
        all.iter()
            .filter_map(|(n, refs)| {
                let mine: Vec<DialogueRef> = refs
                    .iter()
                    .filter(|r| access.can(&r.file, Permission::Read))
                    .cloned()
                    .collect();
                (!mine.is_empty()).then(|| (n.clone(), mine))
            })
            .collect(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_npcs_on_maps() {
        let text = "arch map\nname m\nend\n\
            arch npc\nname Shinon\nx 3\ny 5\narch npc_dialog\nname /city/shinon.msg\nend\nend\n\
            arch guard\nx 1\ny 2\narch event_say\nname city/guard.msg\ntitle Python\nslaying python/dialog/npc_dialog.py\nend\nend\n\
            arch sage\nx 4\ny 4\narch npc_dialog\nend\nend\n\
            arch lever\narch event_say\nname x.msg\ntitle Python\nslaying /python/other.py\nend\nend\n";
        let r = map_refs("maps/city/m", text);
        assert_eq!(
            r,
            vec![
                (
                    "maps/city/shinon.msg".to_string(),
                    DialogueRef {
                        file: "maps/city/m".into(),
                        kind: "map",
                        at: "3, 5".into(),
                        what: "Shinon (npc) speaks it".into(),
                    }
                ),
                (
                    "maps/city/guard.msg".to_string(),
                    DialogueRef {
                        file: "maps/city/m".into(),
                        kind: "map",
                        at: "1, 2".into(),
                        what: "guard speaks it".into(),
                    }
                ),
            ]
        );
    }

    #[test]
    fn finds_includes() {
        let text = r#"{"rules": [
          {"include": ["common.msg", "../shared/a.msg"]},
          {"include": ["/x/b.msg"], "pre": [["quest", "q", "1"]]},
          {"include": ["../../../out.msg"]},
          {"match": ["*"], "pre": [], "post": [], "msg": ["hi"]}
        ]}"#;
        let r = include_refs("maps/city/inn/n.msg", text);
        let found: Vec<(&str, &str, &str)> = r
            .iter()
            .map(|(f, r)| (f.as_str(), r.at.as_str(), r.what.as_str()))
            .collect();
        assert_eq!(
            found,
            vec![
                ("maps/city/inn/common.msg", "rule 1", "includes it"),
                ("maps/city/shared/a.msg", "rule 1", "includes it"),
                (
                    "maps/x/b.msg",
                    "rule 2",
                    "includes it when its conditions hold"
                ),
            ]
        );
    }

    /// Reads every map and dialogue in a crossfire-maps clone, if
    /// `CF_MAPS_DIR` names one: each dialogue used is a file there.
    #[test]
    fn finds_every_user_in_the_maps() {
        let Ok(dir) = std::env::var("CF_MAPS_DIR") else {
            return;
        };
        fn walk(d: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            for e in std::fs::read_dir(d).unwrap().flatten() {
                let p = e.path();
                if e.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                if p.is_dir() {
                    walk(&p, out);
                } else {
                    out.push(p);
                }
            }
        }
        let root = std::path::Path::new(&dir);
        let mut files = Vec::new();
        walk(root, &mut files);
        let mut found: BTreeMap<String, usize> = BTreeMap::new();
        for p in files {
            let Ok(text) = std::fs::read_to_string(&p) else {
                continue;
            };
            let rel = format!("maps/{}", p.strip_prefix(root).unwrap().display());
            let refs = if rel.ends_with(".msg") {
                include_refs(&rel, &text)
            } else if text.starts_with("arch map") {
                map_refs(&rel, &text)
            } else {
                continue;
            };
            for (d, _) in refs {
                *found.entry(d).or_default() += 1;
            }
        }
        let missing: Vec<&String> = found
            .keys()
            .filter(|d| !root.join(d.strip_prefix("maps/").unwrap()).is_file())
            .collect();
        eprintln!("{} dialogues used, missing: {missing:?}", found.len());
        assert!(found.len() >= 50, "{found:?}");
    }
}
