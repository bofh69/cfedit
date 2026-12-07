//! An index of the quests in `.quests` files: each quest's name, title and
//! step numbers, and the file that defines it. The dialogue editor checks
//! and links the quests and steps a dialogue reads and sets with it.
//!
//! The format is read the way the server reads it: `quest NAME` … `end_quest`,
//! with `title`, `step N` … `end_step`, `finishes_quest` inside a step, and
//! `description`/`comment`/`setwhen` blocks, whose lines are skipped.
//!
//! A second index, of what refers to each quest and its steps, serves the
//! quest editor: dialogue rules (`quest` and `questdone` conditions, `quest`
//! effects), map objects running the maps' `python/quests` scripts
//! (`quest_advance_*` and other events, `drop_if_quest`), other quests
//! (`setwhen` conditions and `parent`) and Python scripts that name it.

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

/// A range of steps a reference checks: `to` is `None` for "this step or
/// later".
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub struct StepRange {
    pub from: i64,
    pub to: Option<i64>,
}

/// Something that refers to a quest.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct QuestRef {
    /// The file it is in, with its mount (`maps/…`).
    pub file: String,
    /// `dialogue`, `map`, `quest` or `script`.
    pub kind: &'static str,
    /// Where in the file: a rule, a tile, a quest and step.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub at: String,
    /// What it does, in words.
    pub what: String,
    /// The steps it checks the player is at.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub reads: Vec<StepRange>,
    /// The steps it moves the player to.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sets: Vec<i64>,
    /// It checks that the quest is finished.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub finished: bool,
}

/// `A-B` or `N` as the quest scripts read them (`N` is exactly `N`).
fn range(s: &str) -> Option<StepRange> {
    match s.split_once('-') {
        Some((a, b)) => Some(StepRange {
            from: a.trim().parse().ok()?,
            to: Some(b.trim().parse().ok()?),
        }),
        None => {
            let n = s.trim().parse().ok()?;
            Some(StepRange {
                from: n,
                to: Some(n),
            })
        }
    }
}

/// The `stage` of a dialogue `quest` condition: `N` (at least `N`), `=N`
/// or `A-B`, as `python/dialog/pre/quest.py` reads it.
fn dialogue_stage(s: &str) -> Option<StepRange> {
    if let Some(n) = s.strip_prefix('=') {
        let n = n.trim().parse().ok()?;
        return Some(StepRange {
            from: n,
            to: Some(n),
        });
    }
    if s.contains('-') {
        return range(s);
    }
    Some(StepRange {
        from: s.trim().parse().ok()?,
        to: None,
    })
}

/// A `setwhen` line: `QUEST A-B`, `QUEST <=N`, `QUEST N` or
/// `QUEST finished`, as the server reads it.
pub fn setwhen_condition(line: &str) -> Option<(String, Option<StepRange>)> {
    let (quest, state) = line.trim().split_once(char::is_whitespace)?;
    let state = state.trim();
    if state.starts_with("finished") {
        return Some((quest.to_string(), None));
    }
    let r = if let Some(n) = state.strip_prefix("<=") {
        StepRange {
            from: 0,
            to: Some(n.trim().parse().ok()?),
        }
    } else {
        range(state)?
    };
    Some((quest.to_string(), Some(r)))
}

type Refs = Vec<(String, QuestRef)>;

/// What the quests in a `.quests` file say about other quests: `parent`
/// and `setwhen` conditions.
pub fn quest_file_refs(path: &str, text: &str) -> Refs {
    let mut out = Vec::new();
    let mut quest = String::new();
    let mut step: Option<i64> = None;
    let mut in_setwhen = false;
    let mut skip_until: Option<&str> = None;
    for line in text.lines() {
        let line = line.trim();
        if let Some(end) = skip_until {
            if line == end {
                skip_until = None;
            }
            continue;
        }
        if in_setwhen {
            if line == "end_setwhen" {
                in_setwhen = false;
            } else if let Some((target, r)) = setwhen_condition(line) {
                out.push((
                    target,
                    QuestRef {
                        file: path.to_string(),
                        kind: "quest",
                        at: match step {
                            Some(n) => format!("{quest}, step {n}"),
                            None => quest.clone(),
                        },
                        what: format!("moves the player on in {quest} when: {line}"),
                        reads: r.into_iter().collect(),
                        sets: vec![],
                        finished: r.is_none(),
                    },
                ));
            }
            continue;
        }
        let (key, value) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
        let value = value.trim();
        match key {
            "description" => skip_until = Some("end_description"),
            "comment" => skip_until = Some("end_comment"),
            "setwhen" => in_setwhen = true,
            "quest" if !value.is_empty() => {
                quest = value.to_string();
                step = None;
            }
            "step" => step = value.parse().ok(),
            "end_step" => step = None,
            "parent" if step.is_none() && !value.is_empty() => out.push((
                value.to_string(),
                QuestRef {
                    file: path.to_string(),
                    kind: "quest",
                    at: quest.clone(),
                    what: format!("{quest} is part of it"),
                    reads: vec![],
                    sets: vec![],
                    finished: false,
                },
            )),
            _ => {}
        }
    }
    out
}

/// The quest conditions and effects of a dialogue's rules.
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
        for key in ["pre", "post"] {
            let Some(steps) = rule.get(key).and_then(|s| s.as_array()) else {
                continue;
            };
            for step in steps {
                let Some(args) = step.as_array() else {
                    continue;
                };
                let args: Vec<&str> = args.iter().filter_map(|a| a.as_str()).collect();
                let (Some(&name), Some(&quest)) = (args.first(), args.get(1)) else {
                    continue;
                };
                let stage = args.get(2).copied();
                let mut r = QuestRef {
                    file: path.to_string(),
                    kind: "dialogue",
                    at: at.clone(),
                    what: String::new(),
                    reads: vec![],
                    sets: vec![],
                    finished: false,
                };
                match (key, name) {
                    ("pre", "quest") => {
                        let Some(s) = stage else { continue };
                        r.what = format!("answers when the player is at step {s}");
                        r.reads.extend(dialogue_stage(s));
                    }
                    ("pre", "questdone") => {
                        r.what = "answers when the player has finished it".into();
                        r.finished = true;
                    }
                    ("post", "quest") => {
                        let Some(s) = stage else { continue };
                        r.what = format!("moves the player to step {s}");
                        r.sets.extend(s.trim().parse::<i64>().ok());
                    }
                    _ => continue,
                }
                out.push((quest.to_string(), r));
            }
        }
    }
    out
}

/// What the maps' `python/quests` scripts do with their parameters (the
/// event object's `name`): the quest, then its rules.
fn script_ref(script: &str, params: &str) -> Option<(String, Vec<StepRange>, Vec<i64>, String)> {
    let mut words = params.split_whitespace();
    let quest = words.next()?.to_string();
    let rest: Vec<&str> = words.collect();
    let mut reads = Vec::new();
    let mut sets = Vec::new();
    let what = match script {
        "QuestAdvance.py" => {
            for rule in &rest {
                if let Some((from, to)) = rule.split_once('>') {
                    reads.extend(range(from));
                    sets.extend(to.trim().parse::<i64>().ok());
                }
            }
            format!("moves the player on: {}", rest.join(" "))
        }
        "QuestApplyIf.py" => {
            reads.extend(rest.iter().filter_map(|r| range(r)));
            format!("can only be applied at step {}", rest.join(" "))
        }
        "QuestTriggerConnect.py" => {
            reads.extend(rest.first().and_then(|r| range(r)));
            format!(
                "works connection {} at step {}",
                rest.get(1).unwrap_or(&"?"),
                rest.first().unwrap_or(&"?")
            )
        }
        "QuestEssentialUntil.py" => {
            let n = rest.first()?.parse().ok()?;
            reads.push(StepRange { from: n, to: None });
            format!("cannot be dropped before step {n}")
        }
        _ => return None,
    };
    Some((quest, reads, sets, what))
}

/// Map objects that run the quest scripts, and items with
/// `drop_if_quest`.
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
        let mut push = |quest: String, reads, sets, what: String| {
            let on = holder.map(|h| format!(" on {h}")).unwrap_or_default();
            out.push((
                quest,
                QuestRef {
                    file: path.to_string(),
                    kind: "map",
                    at: at.to_string(),
                    what: format!("{}{on} {what}", o.name),
                    reads,
                    sets,
                    finished: false,
                },
            ));
        };
        let slaying = attr(o, "slaying").or_else(|| {
            o.name
                .starts_with("quest_advance_")
                .then_some("/python/quests/QuestAdvance.py")
        });
        if let Some(script) = slaying.and_then(|s| s.strip_prefix("/python/quests/"))
            && let Some((quest, reads, sets, what)) =
                script_ref(script, attr(o, "name").unwrap_or(""))
        {
            push(quest, reads, sets, what);
        }
        if let Some(rule) = attr(o, "drop_if_quest") {
            let mut words = rule.split_whitespace();
            if let Some(quest) = words.next() {
                let rest: Vec<&str> = words.collect();
                let reads = rest.iter().filter_map(|r| range(r)).collect();
                push(
                    quest.to_string(),
                    reads,
                    vec![],
                    format!("is only dropped at step {}", rest.join(" ")),
                );
            }
        }
        for f in &o.body {
            if let cf_formats::Field::Inventory(inner) = f {
                walk(inner, Some(&o.name), at, path, out);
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

/// Python files that name a quest in a string.
pub fn script_refs(path: &str, text: &str, quests: &BTreeMap<String, Quest>) -> Refs {
    quests
        .keys()
        .filter(|q| text.contains(&format!("\"{q}\"")) || text.contains(&format!("'{q}'")))
        .map(|q| {
            (
                q.clone(),
                QuestRef {
                    file: path.to_string(),
                    kind: "script",
                    at: String::new(),
                    what: "names the quest".into(),
                    reads: vec![],
                    sets: vec![],
                    finished: false,
                },
            )
        })
        .collect()
}

/// What refers to each quest, rebuilt when a repository's HEAD moves.
pub type QuestRefCache = tokio::sync::Mutex<Option<(String, Arc<BTreeMap<String, Vec<QuestRef>>>)>>;

pub(crate) async fn heads(state: &SharedState) -> ApiResult<String> {
    let mut heads = String::new();
    for repo in &state.repositories {
        heads.push_str(&repo.head().await?);
        heads.push(' ');
    }
    Ok(heads)
}

async fn all_refs(state: &SharedState) -> ApiResult<Arc<BTreeMap<String, Vec<QuestRef>>>> {
    let quests = all_quests(state).await?;
    let heads = heads(state).await?;
    let mut cached = state.quest_refs.lock().await;
    if let Some((k, r)) = cached.as_ref()
        && *k == heads
    {
        return Ok(r.clone());
    }
    let mut refs: BTreeMap<String, Vec<QuestRef>> = BTreeMap::new();
    for repo in &state.repositories {
        let head = repo.head().await?;
        let wanted = repo.grep_files(&head, &["quest", "Quest"]).await?;
        let contents = repo.read_many(&head, &wanted).await?;
        for (rel, bytes) in wanted.iter().zip(contents) {
            let Some(text) = bytes.and_then(|b| String::from_utf8(b).ok()) else {
                continue;
            };
            let path = format!("{}/{rel}", repo.mount);
            let found = if rel.ends_with(".quests") {
                quest_file_refs(&path, &text)
            } else if rel.ends_with(".msg") {
                dialogue_refs(&path, &text)
            } else if rel.ends_with(".py") {
                script_refs(&path, &text, &quests)
            } else if text.starts_with("arch map") {
                map_refs(&path, &text)
            } else {
                continue;
            };
            for (quest, r) in found {
                refs.entry(quest).or_default().push(r);
            }
        }
    }
    let refs = Arc::new(refs);
    *cached = Some((heads, refs.clone()));
    Ok(refs)
}

/// What refers to each quest, from files the user may read.
pub async fn quest_refs(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<BTreeMap<String, Vec<QuestRef>>>> {
    let access = user.access(&state).await?;
    let all = all_refs(&state).await?;
    Ok(Json(
        all.iter()
            .filter_map(|(n, refs)| {
                let mine: Vec<QuestRef> = refs
                    .iter()
                    .filter(|r| access.can(&r.file, Permission::Read))
                    .cloned()
                    .collect();
                (!mine.is_empty()).then(|| (n.clone(), mine))
            })
            .collect(),
    ))
}

/// Every quest in every repository, rebuilt when a repository's HEAD
/// moves. Keyed by the heads it was built from.
pub type QuestCache = tokio::sync::Mutex<Option<(String, Arc<BTreeMap<String, Quest>>)>>;

async fn all_quests(state: &SharedState) -> ApiResult<Arc<BTreeMap<String, Quest>>> {
    let heads = heads(state).await?;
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

    #[test]
    fn reads_setwhen_conditions() {
        let r = |from, to| Some(StepRange { from, to });
        assert_eq!(
            setwhen_condition("a/b 10-20"),
            Some(("a/b".into(), r(10, Some(20))))
        );
        assert_eq!(
            setwhen_condition("a/b <=10"),
            Some(("a/b".into(), r(0, Some(10))))
        );
        assert_eq!(
            setwhen_condition("a/b 30"),
            Some(("a/b".into(), r(30, Some(30))))
        );
        assert_eq!(
            setwhen_condition("a/b finished"),
            Some(("a/b".into(), None))
        );
        assert_eq!(setwhen_condition("a/b"), None);
        assert_eq!(setwhen_condition("a/b soon"), None);
    }

    #[test]
    fn finds_what_quest_files_say_about_other_quests() {
        let text = "quest q\nparent p\ndescription\nparent no\nend_description\nstep 10\nsetwhen\nother 1-2\nlast finished\nend_setwhen\nend_step\nend_quest\n";
        let refs = quest_file_refs("maps/x.quests", text);
        assert_eq!(refs.len(), 3);
        assert_eq!(refs[0].0, "p");
        assert_eq!(refs[0].1.at, "q");
        assert_eq!(refs[1].0, "other");
        assert_eq!(refs[1].1.at, "q, step 10");
        assert_eq!(
            refs[1].1.reads,
            vec![StepRange {
                from: 1,
                to: Some(2)
            }]
        );
        assert_eq!(refs[2].0, "last");
        assert!(refs[2].1.finished);
    }

    #[test]
    fn finds_quests_in_dialogues() {
        let text = r#"{"rules": [
            {"match": ["hi"], "pre": [["quest", "q", "10"], ["token", "a", "b"]], "post": [["quest", "q", "20"]], "msg": [""]},
            {"match": ["*"], "pre": [["quest", "q", "=30"], ["quest", "r", "5-7"], ["questdone", "s"]], "post": [], "msg": [""]}
        ]}"#;
        let refs = dialogue_refs("maps/a.msg", text);
        let got: Vec<_> = refs
            .iter()
            .map(|(q, r)| {
                (
                    q.as_str(),
                    r.at.as_str(),
                    r.reads.clone(),
                    r.sets.clone(),
                    r.finished,
                )
            })
            .collect();
        let r = |from, to| StepRange { from, to };
        assert_eq!(
            got,
            vec![
                ("q", "rule 1 (hi)", vec![r(10, None)], vec![], false),
                ("q", "rule 1 (hi)", vec![], vec![20], false),
                ("q", "rule 2 (*)", vec![r(30, Some(30))], vec![], false),
                ("r", "rule 2 (*)", vec![r(5, Some(7))], vec![], false),
                ("s", "rule 2 (*)", vec![], vec![], true),
            ]
        );
        assert!(dialogue_refs("x", "not json").is_empty());
    }

    #[test]
    fn finds_quest_scripts_on_maps() {
        let text = "arch map\nwidth 5\nend\narch corpse\nx 3\ny 4\narch quest_advance_apply\nname q 10>20 0-5>30\nend\narch event_apply\ntitle Python\nslaying /python/quests/QuestApplyIf.py\nname q 40-50 60\nend\nend\narch sword\nx 1\ndrop_if_quest r 10\nend\narch event_trigger\nslaying /python/quests/QuestTriggerConnect.py\nname s 20 7\nend\n";
        let refs = map_refs("maps/m", text);
        let r = |from, to| StepRange { from, to: Some(to) };
        assert_eq!(refs.len(), 4);
        assert_eq!(refs[0].0, "q");
        assert_eq!(refs[0].1.at, "3, 4");
        assert_eq!(refs[0].1.reads, vec![r(10, 10), r(0, 5)]);
        assert_eq!(refs[0].1.sets, vec![20, 30]);
        assert!(refs[0].1.what.starts_with("quest_advance_apply on corpse"));
        assert_eq!(refs[1].1.reads, vec![r(40, 50), r(60, 60)]);
        assert!(refs[1].1.sets.is_empty());
        assert_eq!((refs[2].0.as_str(), refs[2].1.at.as_str()), ("r", "1, 0"));
        assert_eq!(refs[3].0, "s");
        assert_eq!(refs[3].1.reads, vec![r(20, 20)]);
        assert!(refs[3].1.what.contains("connection 7"));
    }

    #[test]
    fn finds_quest_names_in_scripts() {
        let mut quests = BTreeMap::new();
        quests.insert("a/b".to_string(), Quest::default());
        quests.insert("c".to_string(), Quest::default());
        let refs = script_refs("maps/x.py", "p.QuestStart('a/b', 10)\n# c\n", &quests);
        assert_eq!(refs.len(), 1);
        assert_eq!(refs[0].0, "a/b");
    }

    /// With `CF_MAPS_DIR` set: references are found for most quests, and
    /// nearly all of them name quests that exist.
    #[test]
    fn finds_references_in_the_maps() {
        let Ok(dir) = std::env::var("CF_MAPS_DIR") else {
            return;
        };
        fn walk(d: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                let p = e.path();
                if p.file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with('.'))
                {
                    continue;
                }
                if p.is_dir() {
                    walk(&p, out);
                } else {
                    out.push(p);
                }
            }
        }
        let mut files = Vec::new();
        walk(std::path::Path::new(&dir), &mut files);
        let texts: Vec<(String, String)> = files
            .iter()
            .filter_map(|f| {
                let t = std::fs::read_to_string(f).ok()?;
                (t.contains("quest") || t.contains("Quest")).then(|| (f.display().to_string(), t))
            })
            .collect();
        let mut quests = BTreeMap::new();
        for (p, t) in texts.iter().filter(|(p, _)| p.ends_with(".quests")) {
            quests.extend(parse_quests(p, t));
        }
        let mut refs: Refs = Vec::new();
        for (p, t) in &texts {
            refs.extend(if p.ends_with(".quests") {
                quest_file_refs(p, t)
            } else if p.ends_with(".msg") {
                dialogue_refs(p, t)
            } else if p.ends_with(".py") {
                script_refs(p, t, &quests)
            } else if t.starts_with("arch map") {
                map_refs(p, t)
            } else {
                vec![]
            });
        }
        let used: std::collections::BTreeSet<&str> = refs.iter().map(|(q, _)| q.as_str()).collect();
        let unknown: Vec<_> = refs
            .iter()
            .filter(|(q, _)| !quests.contains_key(q))
            .collect();
        let maps = refs.iter().filter(|(_, r)| r.kind == "map").count();
        eprintln!(
            "{} references to {} of {} quests ({maps} on maps); {} to unknown quests: {:?}",
            refs.len(),
            used.len(),
            quests.len(),
            unknown.len(),
            unknown
                .iter()
                .map(|(q, r)| format!("{q} in {}", r.file))
                .collect::<Vec<_>>()
        );
        assert!(maps > 100);
        assert!(used.len() * 10 > quests.len() * 8);
        assert!(unknown.len() * 20 < refs.len());
    }
}
