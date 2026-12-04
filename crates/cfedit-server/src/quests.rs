//! An index of the quests in `.quests` files: each quest's name, title and
//! step numbers, and the file that defines it. The dialogue editor checks
//! and links the quests and steps a dialogue reads and sets with it.
//!
//! The format is read the way the server reads it: `quest NAME` … `end_quest`,
//! with `title`, `step N` … `end_step`, `finishes_quest` inside a step, and
//! `description`/`comment`/`setwhen` blocks, whose lines are skipped.

use crate::access::Permission;
use crate::api::{ApiResult, SharedState};
use crate::auth::CurrentUser;
use axum::{Json, extract::State};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
pub struct Quest {
    /// The `.quests` file that defines it, with its mount (`maps/…`).
    pub file: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub title: String,
    /// The step numbers, in file order.
    pub steps: Vec<i64>,
    /// The steps that finish the quest.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub finishing: Vec<i64>,
}

/// The quests a `.quests` file defines, by name.
pub fn parse_quests(path: &str, text: &str) -> Vec<(String, Quest)> {
    let mut out = Vec::new();
    let mut current: Option<(String, Quest)> = None;
    let mut step: Option<i64> = None;
    // The keyword that closes the block being skipped.
    let mut skip_until: Option<&str> = None;
    for line in text.lines() {
        let line = line.trim();
        if let Some(end) = skip_until {
            if line == end {
                skip_until = None;
            }
            continue;
        }
        let (key, value) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
        let value = value.trim();
        match key {
            "description" => skip_until = Some("end_description"),
            "comment" => skip_until = Some("end_comment"),
            "setwhen" => skip_until = Some("end_setwhen"),
            "quest" if !value.is_empty() => {
                if let Some(q) = current.take() {
                    out.push(q);
                }
                current = Some((
                    value.to_string(),
                    Quest {
                        file: path.to_string(),
                        ..Default::default()
                    },
                ));
            }
            "title" => {
                if let Some((_, q)) = current.as_mut()
                    && step.is_none()
                {
                    q.title = value.to_string();
                }
            }
            "step" => {
                step = value.parse().ok();
                if let (Some(n), Some((_, q))) = (step, current.as_mut()) {
                    q.steps.push(n);
                }
            }
            "finishes_quest" => {
                if let (Some(n), Some((_, q))) = (step, current.as_mut()) {
                    q.finishing.push(n);
                }
            }
            "end_step" => step = None,
            "end_quest" => {
                if let Some(q) = current.take() {
                    out.push(q);
                }
                step = None;
            }
            _ => {}
        }
    }
    if let Some(q) = current.take() {
        out.push(q);
    }
    out
}

/// Every quest in every repository, rebuilt when a repository's HEAD
/// moves. Keyed by the heads it was built from.
pub type QuestCache = tokio::sync::Mutex<Option<(String, Arc<BTreeMap<String, Quest>>)>>;

async fn all_quests(state: &SharedState) -> ApiResult<Arc<BTreeMap<String, Quest>>> {
    let mut heads = String::new();
    for repo in &state.repositories {
        heads.push_str(&repo.head().await?);
        heads.push(' ');
    }
    let mut cached = state.quest_index.lock().await;
    if let Some((k, q)) = cached.as_ref()
        && *k == heads
    {
        return Ok(q.clone());
    }
    let mut quests = BTreeMap::new();
    for repo in &state.repositories {
        let head = repo.head().await?;
        let wanted: Vec<String> = repo
            .list_tree(&head)
            .await?
            .into_iter()
            .filter(|p| p.ends_with(".quests"))
            .collect();
        let contents = repo.read_many(&head, &wanted).await?;
        for (rel, bytes) in wanted.iter().zip(contents) {
            let Some(text) = bytes.and_then(|b| String::from_utf8(b).ok()) else {
                continue;
            };
            let path = format!("{}/{rel}", repo.mount);
            for (name, q) in parse_quests(&path, &text) {
                quests.insert(name, q);
            }
        }
    }
    let quests = Arc::new(quests);
    *cached = Some((heads, quests.clone()));
    Ok(quests)
}

/// The quests in files the user may read.
pub async fn quests(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<BTreeMap<String, Quest>>> {
    let access = user.access(&state).await?;
    let all = all_quests(&state).await?;
    Ok(Json(
        all.iter()
            .filter(|(_, q)| access.can(&q.file, Permission::Read))
            .map(|(n, q)| (n.clone(), q.clone()))
            .collect(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_quests_and_steps() {
        let text = "# about\nquest scorn/Foo\ntitle The foo\nface foo.111\ndescription\nstep 99 is not a step\nend_description\nstep 10\ndescription\nFirst\nend_description\nsetwhen\nother 1-2\nend_setwhen\nend_step\nstep 20\nfinishes_quest\ndescription\nDone\nend_description\nend_step\nend_quest\nquest bar\nstep 1\nend_step\nend_quest\n";
        let q = parse_quests("maps/x.quests", text);
        assert_eq!(q.len(), 2);
        assert_eq!(q[0].0, "scorn/Foo");
        assert_eq!(
            q[0].1,
            Quest {
                file: "maps/x.quests".into(),
                title: "The foo".into(),
                steps: vec![10, 20],
                finishing: vec![20],
            }
        );
        assert_eq!(q[1].1.steps, vec![1]);
    }

    /// With `CF_MAPS_DIR` set: every `quest` line of the maps' `.quests`
    /// files gives a quest with steps.
    #[test]
    fn reads_every_quest_in_the_maps() {
        fn walk(d: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, out);
                } else if p.extension().is_some_and(|x| x == "quests") {
                    out.push(p);
                }
            }
        }
        let Ok(dir) = std::env::var("CF_MAPS_DIR") else {
            return;
        };
        let mut files = Vec::new();
        walk(std::path::Path::new(&dir), &mut files);
        let mut count = 0;
        for f in files {
            let text = std::fs::read_to_string(&f).unwrap();
            let want = text.lines().filter(|l| l.starts_with("quest ")).count();
            let got = parse_quests("x", &text);
            assert_eq!(got.len(), want, "{}", f.display());
            for (name, q) in &got {
                assert!(
                    !q.steps.is_empty(),
                    "{name} in {} has no steps",
                    f.display()
                );
            }
            count += got.len();
        }
        assert!(count > 0);
    }
}
