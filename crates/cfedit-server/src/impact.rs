//! The arch impact check: what a change to an `.arc` file does to the
//! files that use its arches.
//!
//! An arch is affected when the change removes it (or renames it, which
//! looks the same) or changes its attributes, a `More` part's included.
//! Uses are `arch NAME` objects on maps (with their tiles, inventories
//! counted on the tile of what holds them), and lines naming the arch in
//! other files: `arch` in treasure lists and arch inventories,
//! `other_arch`, `def_arch` in artifacts, and the `arch` lists of
//! formulae. A use of a removed arch *breaks*; a use of a changed one
//! *changes behaviour*.
//!
//! Files are found with `git grep` at each repository's head, then read
//! and parsed in batches, so the reviewer sees the first results at once
//! and asks for more.

use crate::access::{Access, Permission};
use crate::api::{ApiResult, SharedState};
use cf_formats::{Document, Field, FileKind, Item, Object};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, Instant};

/// Keys whose values name arches, in files other than maps.
const REF_KEYS: &[&str] = &["arch", "other_arch", "def_arch"];

/// Tiles and lines listed per file; the count says how many there are.
const MAX_PLACES: usize = 200;

/// Files read with one `git cat-file`.
const CHUNK: usize = 64;

/// An arch the change removes or alters.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Affected {
    pub name: String,
    /// Gone from the file (removed or renamed): its uses break.
    pub removed: bool,
    /// The attributes whose values changed (for a changed arch).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub attributes: Vec<String>,
}

/// One arch: its head and `More` parts, each as its attributes in order.
type Parts = Vec<Vec<(String, String)>>;

fn fields(o: &Object) -> Vec<(String, String)> {
    o.body
        .iter()
        .filter_map(|f| match f {
            Field::Attr { key, value, .. } => {
                Some((key.clone(), value.clone().unwrap_or_default()))
            }
            Field::Block { key, lines, .. } => Some((key.clone(), lines.concat())),
            Field::Inventory(i) => Some(("arch".into(), i.to_text())),
            Field::Raw(_) => None,
        })
        .collect()
}

/// The arches of an `.arc` file by name; a `More` part joins the arch
/// before it.
fn arches(doc: &Document) -> BTreeMap<String, Parts> {
    let mut out: BTreeMap<String, Parts> = BTreeMap::new();
    let mut current: Option<String> = None;
    let mut more = false;
    for item in &doc.items {
        match item {
            Item::More(_) => more = true,
            Item::Raw(_) => {}
            Item::Object(o) => {
                match (&current, more) {
                    (Some(head), true) => {
                        if let Some(p) = out.get_mut(head) {
                            p.push(fields(o));
                        }
                    }
                    _ => {
                        // A second definition of a name: the first counts,
                        // as for the game server's first-loaded arch.
                        out.entry(o.name.clone()).or_insert_with(|| vec![fields(o)]);
                        current = Some(o.name.clone());
                    }
                }
                more = false;
            }
        }
    }
    out
}

/// Every key whose values differ between two attribute lists.
fn changed_keys(a: &[(String, String)], b: &[(String, String)], out: &mut BTreeSet<String>) {
    fn group(l: &[(String, String)]) -> BTreeMap<&str, Vec<&str>> {
        let mut m: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
        for (k, v) in l {
            m.entry(k.as_str()).or_default().push(v.as_str());
        }
        m
    }
    let (ga, gb) = (group(a), group(b));
    for k in ga.keys().chain(gb.keys()) {
        if ga.get(k) != gb.get(k) {
            out.insert((*k).to_string());
        }
    }
}

/// The arches removed or changed from `old` to `new` (both `.arc` text).
/// Text that does not parse gives nothing: the checks report it.
pub fn affected(old: &str, new: &str) -> Vec<Affected> {
    let (Ok(a), Ok(b)) = (
        cf_formats::parse_as(old, FileKind::Arch),
        cf_formats::parse_as(new, FileKind::Arch),
    ) else {
        return Vec::new();
    };
    let (before, after) = (arches(&a), arches(&b));
    let mut out = Vec::new();
    for (name, parts) in &before {
        match after.get(name) {
            None => out.push(Affected {
                name: name.clone(),
                removed: true,
                attributes: Vec::new(),
            }),
            Some(now) if now != parts => {
                let mut keys = BTreeSet::new();
                for (p, q) in parts.iter().zip(now) {
                    changed_keys(p, q, &mut keys);
                }
                if parts.len() != now.len() {
                    keys.insert("More".into());
                }
                out.push(Affected {
                    name: name.clone(),
                    removed: false,
                    attributes: keys.into_iter().collect(),
                });
            }
            Some(_) => {}
        }
    }
    out
}

/// What one file uses of the affected arches.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct Uses {
    /// The arches it uses, by name.
    pub arches: BTreeSet<String>,
    /// How many uses.
    pub count: usize,
    /// On a map: the tiles (x, y), each once, at most [`MAX_PLACES`].
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tiles: Vec<(i64, i64)>,
    /// Elsewhere: the line numbers (from 1), at most [`MAX_PLACES`].
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub lines: Vec<usize>,
}

impl Uses {
    fn add(&mut self, name: &str) {
        self.arches.insert(name.to_string());
        self.count += 1;
    }
}

fn map_uses(o: &Object, tile: (i64, i64), names: &BTreeSet<String>, out: &mut Uses) {
    let mut used = false;
    if names.contains(&o.name) {
        out.add(&o.name);
        used = true;
    }
    if let Some(other) = o.attr("other_arch").map(str::trim)
        && names.contains(other)
    {
        out.add(other);
        used = true;
    }
    if used && out.tiles.len() < MAX_PLACES && !out.tiles.contains(&tile) {
        out.tiles.push(tile);
    }
    for i in o.inventory() {
        map_uses(i, tile, names, out);
    }
}

/// The uses of `names` in a file's text, or `None` when it has none.
pub fn uses_in(text: &str, names: &BTreeSet<String>) -> Option<Uses> {
    let mut out = Uses::default();
    let map = if text.starts_with("arch map") {
        cf_formats::parse(text).ok().flatten()
    } else {
        None
    };
    if let Some(doc) = map {
        for (k, o) in doc.objects().enumerate() {
            if k == 0 && o.name == "map" {
                continue;
            }
            let tile = (o.int_attr("x", 0), o.int_attr("y", 0));
            map_uses(o, tile, names, &mut out);
        }
    } else {
        for (n, line) in text.lines().enumerate() {
            let Some((key, value)) = line.trim().split_once(char::is_whitespace) else {
                continue;
            };
            if !REF_KEYS.contains(&key) {
                continue;
            }
            let mut used = false;
            // Formulae list several: `arch a,b,c`.
            for name in value.split(',').map(str::trim) {
                if names.contains(name) {
                    out.add(name);
                    used = true;
                }
            }
            if used && out.lines.len() < MAX_PLACES {
                out.lines.push(n + 1);
            }
        }
    }
    (out.count > 0).then_some(out)
}

/// A file that uses affected arches.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Row {
    pub file: String,
    /// It uses a removed arch.
    pub breaks: bool,
    #[serde(flatten)]
    pub uses: Uses,
}

/// Uses in files the reviewer may not read, or in other people's copies:
/// counted, not named.
#[derive(Debug, Clone, Copy, Default, Serialize, PartialEq, Eq)]
pub struct Unnamed {
    pub breaks: usize,
    pub changes: usize,
}

impl Unnamed {
    fn add(&mut self, breaks: bool) {
        if breaks {
            self.breaks += 1;
        } else {
            self.changes += 1;
        }
    }
}

/// One batch of the scan.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Batch {
    pub rows: Vec<Row>,
    pub hidden: Unnamed,
    /// Files checked so far (with the ones before the cursor).
    pub scanned: usize,
    /// Files that mention an affected arch's name, to be checked.
    pub total: usize,
    /// Where the next batch starts, when there is more.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<usize>,
}

/// When a batch stops.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// After this many files found …
    pub rows: usize,
    /// … or this long, whichever comes first.
    pub time: Duration,
}

/// The file the request changes, with its proposed text: scanned in
/// place of the version in git.
pub struct Own<'a> {
    pub path: &'a str,
    pub text: &'a str,
}

/// The files in the repositories that mention any of `names`, sorted,
/// each as (repository, path in it, commit).
async fn candidates(
    state: &SharedState,
    names: &BTreeSet<String>,
) -> ApiResult<Vec<(usize, String, String)>> {
    let words: Vec<&str> = names.iter().map(String::as_str).collect();
    let mut out = Vec::new();
    if words.is_empty() {
        return Ok(out);
    }
    for (k, repo) in state.repositories.iter().enumerate() {
        let head = repo.head().await?;
        for rel in repo.grep_files(&head, &words).await? {
            out.push((k, rel, head.clone()));
        }
    }
    out.sort_by(|a, b| {
        let m = |x: &(usize, String, String)| (state.repositories[x.0].mount.clone(), x.1.clone());
        m(a).cmp(&m(b))
    });
    Ok(out)
}

/// Checks the files that mention `affected` arches, from `cursor` on,
/// until `limits` (or to the end without them). The reviewer's `access`
/// decides which files are named.
pub async fn scan(
    state: &SharedState,
    access: &Access,
    affected: &[Affected],
    own: &Own<'_>,
    cursor: usize,
    limits: Option<Limits>,
) -> ApiResult<Batch> {
    let names: BTreeSet<String> = affected.iter().map(|a| a.name.clone()).collect();
    let removed: BTreeSet<&str> = affected
        .iter()
        .filter(|a| a.removed)
        .map(|a| a.name.as_str())
        .collect();
    let mut files = candidates(state, &names).await?;
    // The changed file itself counts as proposed: its own references to an
    // arch it removes break.
    files.retain(|(k, rel, _)| format!("{}/{rel}", state.repositories[*k].mount) != own.path);
    let mut batch = Batch {
        total: files.len() + 1,
        ..Batch::default()
    };
    let started = Instant::now();
    let mut pos = cursor.min(batch.total);
    let record = |file: String, uses: Uses, batch: &mut Batch| {
        let breaks = uses.arches.iter().any(|a| removed.contains(a.as_str()));
        if access.can(&file, Permission::Read) {
            batch.rows.push(Row { file, breaks, uses });
        } else {
            batch.hidden.add(breaks);
        }
    };
    if pos == 0 {
        if let Some(uses) = uses_in(own.text, &names) {
            record(own.path.to_string(), uses, &mut batch);
        }
        pos = 1;
    }
    while pos < batch.total {
        if let Some(l) = limits
            && (batch.rows.len() >= l.rows || started.elapsed() >= l.time)
        {
            break;
        }
        // The files are sorted by repository, so a chunk is read with one
        // `git cat-file` per repository in it.
        let chunk = &files[pos - 1..(pos - 1 + CHUNK).min(files.len())];
        let mut i = 0;
        while i < chunk.len() {
            let (k, _, head) = &chunk[i];
            let same = chunk[i..].iter().take_while(|c| c.0 == *k).count();
            let rels: Vec<String> = chunk[i..i + same].iter().map(|c| c.1.clone()).collect();
            let repo = &state.repositories[*k];
            let contents = repo.read_many(head, &rels).await?;
            for (rel, bytes) in rels.iter().zip(contents) {
                let Some(text) = bytes.and_then(|b| String::from_utf8(b).ok()) else {
                    continue;
                };
                if let Some(uses) = uses_in(&text, &names) {
                    record(format!("{}/{rel}", repo.mount), uses, &mut batch);
                }
            }
            i += same;
        }
        pos += chunk.len();
    }
    batch.scanned = pos;
    batch.next = (pos < batch.total).then_some(pos);
    Ok(batch)
}

/// Uses in other people's open copies (and the reviewer's own, which are
/// not shown here either): counted per copy. `own_copy` is the request's.
pub async fn in_copies(
    state: &SharedState,
    affected: &[Affected],
    own_copy: Option<i64>,
) -> ApiResult<Unnamed> {
    let names: BTreeSet<String> = affected.iter().map(|a| a.name.clone()).collect();
    let mut out = Unnamed::default();
    if names.is_empty() {
        return Ok(out);
    }
    let copies: Vec<(i64, String)> = sqlx::query_as(
        "SELECT c.id, v.blob_sha256 FROM copy c
         JOIN copy_version v ON v.copy_id = c.id
         WHERE c.state != 'committed'
           AND v.number = (SELECT MAX(number) FROM copy_version WHERE copy_id = c.id)",
    )
    .fetch_all(&state.store.pool)
    .await?;
    for (id, blob) in copies {
        if Some(id) == own_copy {
            continue;
        }
        let Ok(bytes) = state.store.get_blob(&blob).await else {
            continue;
        };
        let Ok(text) = String::from_utf8(bytes) else {
            continue;
        };
        if let Some(uses) = uses_in(&text, &names) {
            out.add(
                uses.arches
                    .iter()
                    .any(|a| affected.iter().any(|x| x.removed && &x.name == a)),
            );
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const OLD: &str = "Object sword\nface sword.111\ndam 4\nend\n\
Object dagger\nface dagger.111\nend\n\
Object big\nface big.111\nend\nMore\nObject big_2\nx 1\nend\n";

    fn set(names: &[&str]) -> BTreeSet<String> {
        names.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn removed_and_changed_arches_are_found() {
        let new = "Object sword\nface sword.111\ndam 6\nend\n\
Object big\nface big.111\nend\nMore\nObject big_2\nx 1\nmove_block all\nend\n\
Object axe\nend\n";
        let found = affected(OLD, new);
        assert_eq!(
            found,
            vec![
                Affected {
                    name: "big".into(),
                    removed: false,
                    attributes: vec!["move_block".into()],
                },
                Affected {
                    name: "dagger".into(),
                    removed: true,
                    attributes: vec![],
                },
                Affected {
                    name: "sword".into(),
                    removed: false,
                    attributes: vec!["dam".into()],
                },
            ]
        );
        // Only comments or order changed: nothing.
        let moved = "# Weapons\nObject dagger\nface dagger.111\nend\n\
Object sword\nface sword.111\ndam 4\nend\n\
Object big\nface big.111\nend\nMore\nObject big_2\nx 1\nend\n";
        assert!(affected(OLD, moved).is_empty());
    }

    #[test]
    fn uses_on_maps_have_tiles() {
        let map = "arch map\nwidth 4\nheight 4\nend\n\
arch grass\nx 1\ny 2\nend\n\
arch chest\nx 1\ny 2\narch dagger\nend\nend\n\
arch dagger\nx 3\ny 0\nend\n\
arch altar\nx 0\ny 0\nother_arch sword\nend\n";
        let u = uses_in(map, &set(&["dagger", "sword"])).unwrap();
        assert_eq!(u.arches, set(&["dagger", "sword"]));
        assert_eq!(u.count, 3);
        assert_eq!(u.tiles, vec![(1, 2), (3, 0), (0, 0)]);
        assert!(uses_in(map, &set(&["axe"])).is_none());
        // A name that only starts like a used one is not a use.
        assert!(uses_in(map, &set(&["dag"])).is_none());
    }

    #[test]
    fn uses_elsewhere_have_lines() {
        let treasure = "treasure weapons\narch dagger\nchance 10\nmore\narch sword\nend\n";
        let u = uses_in(treasure, &set(&["dagger"])).unwrap();
        assert_eq!((u.count, u.lines.clone()), (1, vec![2]));
        let formula = "Object recipe\narch dagger, sword\nend\n";
        let u = uses_in(formula, &set(&["dagger", "sword"])).unwrap();
        assert_eq!((u.count, u.lines), (2, vec![2]));
        // Defining an arch is not using it.
        assert!(uses_in("Object dagger\nend\n", &set(&["dagger"])).is_none());
    }
}
