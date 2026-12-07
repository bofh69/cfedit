//! An index of what starts each CFAnim scene (the server's Animator
//! plugin, `.animation` and `.anim` files under `maps/`), for the scene
//! editor: map objects with an event whose `title` is `Animator` and whose
//! `slaying` is the scene's path, and dialogue rules with an
//! `["animate", path, scene]` effect.
//!
//! Python scripts that start a scene through an event (`who.Event(…)`)
//! name it only at run time, so they are not found.

use crate::access::Permission;
use crate::api::{ApiResult, SharedState};
use crate::auth::CurrentUser;
use axum::{Json, extract::State};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;

/// Something that starts a scene.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AnimRef {
    /// The file it is in (`maps/…`).
    pub file: String,
    /// `map` or `dialogue`.
    pub kind: &'static str,
    /// Where in the file: `x, y` on a map, `rule N (…)` in a dialogue.
    pub at: String,
    /// What it is, in words.
    pub what: String,
    /// The scene (block) it asks for, if it names one; else the file's
    /// `animation`.
    pub animation: Option<String>,
    /// An `event_user`, which a script fires with the scene's name as
    /// its message: the scene is not known here.
    pub from_script: bool,
}

type Refs = Vec<(String, AnimRef)>;

/// The scene's file from an absolute path in the maps (`/a/b.anim`).
fn scene_file(slaying: &str) -> Option<String> {
    let p = slaying.trim();
    let rel = p.strip_prefix('/')?;
    (!rel.is_empty() && !rel.split('/').any(|s| s == ".." || s.is_empty()))
        .then(|| format!("maps/{rel}"))
}

/// Map objects that hold an `Animator` event.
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
        let named = attr(o, "name").map(|n| format!("{} ({n})", o.name));
        let me = named.as_deref().unwrap_or(&o.name);
        if attr(o, "title") == Some("Animator")
            && let Some(scene) = attr(o, "slaying").and_then(scene_file)
        {
            let on = holder.map(|h| format!(" on {h}")).unwrap_or_default();
            out.push((
                scene,
                AnimRef {
                    file: path.to_string(),
                    kind: "map",
                    at: at.to_string(),
                    what: format!("{}{on} starts it", o.name),
                    animation: None,
                    from_script: o.name == "event_user",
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

/// Dialogue rules with an `animate` effect.
pub fn dialogue_refs(path: &str, text: &str) -> Refs {
    let mut out = Vec::new();
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else {
        return out;
    };
    let Some(rules) = v.get("rules").and_then(|r| r.as_array()) else {
        return out;
    };
    for (i, rule) in rules.iter().enumerate() {
        let words = rule
            .get("match")
            .and_then(|m| m.as_array())
            .map(|m| {
                m.iter()
                    .filter_map(|w| w.as_str())
                    .collect::<Vec<_>>()
                    .join(" | ")
            })
            .unwrap_or_default();
        let at = if words.is_empty() {
            format!("rule {}", i + 1)
        } else {
            format!("rule {} ({words})", i + 1)
        };
        let Some(post) = rule.get("post").and_then(|s| s.as_array()) else {
            continue;
        };
        for step in post {
            let Some(args) = step.as_array() else {
                continue;
            };
            let args: Vec<&str> = args.iter().filter_map(|a| a.as_str()).collect();
            if args.first() != Some(&"animate") {
                continue;
            }
            let Some(scene) = args.get(1).and_then(|p| scene_file(p)) else {
                continue;
            };
            let animation = args.get(2).map(|s| s.to_string()).filter(|s| !s.is_empty());
            out.push((
                scene,
                AnimRef {
                    file: path.to_string(),
                    kind: "dialogue",
                    at: at.clone(),
                    what: "the NPC acts it out".into(),
                    animation,
                    from_script: false,
                },
            ));
        }
    }
    out
}

/// What starts each scene, rebuilt when a repository's HEAD moves.
pub type AnimRefCache = tokio::sync::Mutex<Option<(String, Arc<BTreeMap<String, Vec<AnimRef>>>)>>;

async fn all_refs(state: &SharedState) -> ApiResult<Arc<BTreeMap<String, Vec<AnimRef>>>> {
    let heads = crate::quests::heads(state).await?;
    let mut cached = state.anim_refs.lock().await;
    if let Some((k, r)) = cached.as_ref()
        && *k == heads
    {
        return Ok(r.clone());
    }
    let mut refs: BTreeMap<String, Vec<AnimRef>> = BTreeMap::new();
    for repo in &state.repositories {
        let head = repo.head().await?;
        let wanted = repo.grep_files(&head, &["Animator", "animate"]).await?;
        let contents = repo.read_many(&head, &wanted).await?;
        for (rel, bytes) in wanted.iter().zip(contents) {
            let Some(text) = bytes.and_then(|b| String::from_utf8(b).ok()) else {
                continue;
            };
            let path = format!("{}/{rel}", repo.mount);
            let found = if rel.ends_with(".msg") {
                dialogue_refs(&path, &text)
            } else if text.starts_with("arch map") {
                map_refs(&path, &text)
            } else {
                continue;
            };
            for (scene, r) in found {
                refs.entry(scene).or_default().push(r);
            }
        }
    }
    let refs = Arc::new(refs);
    *cached = Some((heads, refs.clone()));
    Ok(refs)
}

/// What starts each scene, from files the user may read.
pub async fn anim_refs(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<BTreeMap<String, Vec<AnimRef>>>> {
    let access = user.access(&state).await?;
    let all = all_refs(&state).await?;
    Ok(Json(
        all.iter()
            .filter_map(|(n, refs)| {
                let mine: Vec<AnimRef> = refs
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
    fn finds_events_on_maps() {
        let text = "arch map\nname m\nend\narch npc\nname dancer\nx 3\ny 5\narch event_time\ntitle Animator\nslaying /test/a.animation\nend\nend\narch lever\nx 1\ny 2\narch event_apply\ntitle Python\nslaying /test/a.py\nend\nend\n";
        let r = map_refs("maps/test/m", text);
        assert_eq!(
            r,
            vec![(
                "maps/test/a.animation".to_string(),
                AnimRef {
                    file: "maps/test/m".into(),
                    kind: "map",
                    at: "3, 5".into(),
                    what: "event_time on npc (dancer) starts it".into(),
                    animation: None,
                    from_script: false,
                }
            )]
        );
    }

    #[test]
    fn finds_dialogue_effects() {
        let text = r#"{"rules": [
          {"match": ["*"], "pre": [], "post": [["animate", "/x/n.anim", "Another"], ["quest", "q", "1"]], "msg": ["a"]},
          {"match": ["hi", "yo"], "pre": [], "post": [["animate", "/x/n.anim"]], "msg": ["b"]},
          {"match": ["no"], "pre": [], "post": [["animate", "../up"]], "msg": ["c"]}
        ]}"#;
        let r = dialogue_refs("maps/x/n.msg", text);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].0, "maps/x/n.anim");
        assert_eq!(r[0].1.animation.as_deref(), Some("Another"));
        assert_eq!(r[0].1.at, "rule 1 (*)");
        assert_eq!(r[1].1.animation, None);
        assert_eq!(r[1].1.at, "rule 2 (hi | yo)");
    }

    /// Reads every map and dialogue in a crossfire-maps clone, if
    /// `CF_MAPS_DIR` names one.
    #[test]
    fn finds_every_starter_in_the_maps() {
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
                dialogue_refs(&rel, &text)
            } else if text.starts_with("arch map") {
                map_refs(&rel, &text)
            } else {
                continue;
            };
            for (scene, _) in refs {
                *found.entry(scene).or_default() += 1;
            }
        }
        // Every scene started from the maps is a file there.
        for scene in found.keys() {
            let rel = scene.strip_prefix("maps/").unwrap();
            assert!(root.join(rel).is_file(), "{scene} is started but missing");
        }
        assert!(found.len() >= 7, "{found:?}");
    }
}
