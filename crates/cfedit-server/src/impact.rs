//! The arch impact check: what a change to an `.arc`, `.trs` or `.face`
//! file does to the files that use what it defines.
//!
//! What can be affected: arches (`.arc`: `Object` blocks, a `More` part's
//! changes counting for its head), treasure lists (`.trs`: `treasure` and
//! `treasureone` lists), faces and animations (`.face`: `face … end` and
//! `animation … mina` blocks). Each is removed (or renamed, which looks
//! the same) or changed; changes to comments and blank lines are not
//! changes. A use of a removed one *breaks*; a use of a changed one
//! *changes behaviour*.
//!
//! Uses on maps are objects (with their tiles, inventories counted on the
//! tile of what holds them): their arch, and their `other_arch`,
//! `randomitems`, `face` and `animation`. In other files they are lines:
//! `arch`, `other_arch` and `def_arch` (and the `arch` lists of formulae)
//! name arches; `randomitems` and a treasure list's `list` name lists;
//! `face`, `animation` (in arches), `smoothface` and an animation's frames
//! name faces and animations.
//!
//! Files are found with `git grep` at each repository's head, then read
//! and parsed in batches, so the reviewer sees the first results at once
//! and asks for more.

use crate::access::{Access, Permission};
use crate::api::{ApiResult, SharedState};
use cf_formats::treasure::{TreasureFile, TreasureItem};
use cf_formats::{Document, Field, FileKind, Item, Object};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, Instant};

/// Tiles and lines listed per file; the count says how many there are.
const MAX_PLACES: usize = 200;

/// Files read with one `git cat-file`.
const CHUNK: usize = 64;

/// What a name names.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Arch,
    Treasure,
    Face,
    Animation,
}

impl Kind {
    /// What the kind is called after a name, in the list of uses.
    fn label(self, name: &str) -> String {
        match self {
            Kind::Arch => name.to_string(),
            Kind::Treasure => format!("{name} (treasure list)"),
            Kind::Face => format!("{name} (face)"),
            Kind::Animation => format!("{name} (animation)"),
        }
    }
}

/// Keys whose values name something, in files other than maps and
/// `.face` files, and what they name.
fn key_kind(key: &str) -> Option<Kind> {
    match key {
        "arch" | "other_arch" | "def_arch" => Some(Kind::Arch),
        "randomitems" | "list" => Some(Kind::Treasure),
        "face" => Some(Kind::Face),
        "animation" => Some(Kind::Animation),
        _ => None,
    }
}

/// Something the change removes or alters.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Affected {
    pub kind: Kind,
    pub name: String,
    /// Gone from the file (removed or renamed): its uses break.
    pub removed: bool,
    /// The attributes whose values changed (for a changed arch).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub attributes: Vec<String>,
    /// For an arch affected through what it uses: that face, animation or
    /// treasure list.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via: Option<Via>,
}

/// What an arch is affected through.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Via {
    pub kind: Kind,
    pub name: String,
    /// It is removed, so the arch's uses break too.
    pub removed: bool,
}

impl Affected {
    /// Its uses break: it is gone, or what it uses is.
    pub fn breaks(&self) -> bool {
        self.removed || self.via.as_ref().is_some_and(|v| v.removed)
    }
}

/// The arches (from the arch index) that use an affected face, animation
/// or treasure list, as affected through it: maps holding them are
/// affected too. Arches already affected are left out.
pub fn through_arches(
    affected: &[Affected],
    arches: &BTreeMap<String, crate::archindex::ArchInfo>,
) -> Vec<Affected> {
    let find = |kind: Kind, name: Option<&String>| {
        let name = name?;
        affected.iter().find(|a| a.kind == kind && &a.name == name)
    };
    let mut out = Vec::new();
    for (arch, info) in arches {
        if affected
            .iter()
            .any(|a| a.kind == Kind::Arch && &a.name == arch)
        {
            continue;
        }
        let source = find(Kind::Face, info.face.as_ref())
            .or_else(|| find(Kind::Animation, info.animation.as_ref()))
            .or_else(|| find(Kind::Treasure, info.randomitems.as_ref()));
        if let Some(s) = source {
            out.push(Affected {
                kind: Kind::Arch,
                name: arch.clone(),
                removed: false,
                attributes: Vec::new(),
                via: Some(Via {
                    kind: s.kind,
                    name: s.name.clone(),
                    removed: s.removed,
                }),
            });
        }
    }
    out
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
fn affected_arches(old: &str, new: &str) -> Vec<Affected> {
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
                kind: Kind::Arch,
                name: name.clone(),
                removed: true,
                attributes: Vec::new(),
                via: None,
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
                    kind: Kind::Arch,
                    name: name.clone(),
                    removed: false,
                    attributes: keys.into_iter().collect(),
                    via: None,
                });
            }
            Some(_) => {}
        }
    }
    out
}

/// The lines that matter: no comments, blank lines or indentation.
fn significant(text: &str) -> Vec<String> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(str::to_string)
        .collect()
}

/// Named blocks, each as its significant lines, compared: what is gone
/// and what changed.
fn compare(
    before: &BTreeMap<(Kind, String), Vec<String>>,
    after: &BTreeMap<(Kind, String), Vec<String>>,
) -> Vec<Affected> {
    let mut out = Vec::new();
    for ((kind, name), lines) in before {
        let now = after.get(&(*kind, name.clone()));
        if now == Some(lines) {
            continue;
        }
        out.push(Affected {
            kind: *kind,
            name: name.clone(),
            removed: now.is_none(),
            attributes: Vec::new(),
            via: None,
        });
    }
    out
}

/// The treasure lists of a `.trs` file; `None` when it does not parse.
fn treasure_lists(text: &str) -> Option<BTreeMap<(Kind, String), Vec<String>>> {
    let f = TreasureFile::parse(text).ok()?;
    let mut out = BTreeMap::new();
    for l in f.lists() {
        let alone = TreasureFile {
            items: vec![TreasureItem::List(l.clone())],
        };
        out.entry((Kind::Treasure, l.name.clone()))
            .or_insert_with(|| significant(&alone.to_text()));
    }
    Some(out)
}

/// The faces and animations of a `.face` file.
fn face_blocks(text: &str) -> BTreeMap<(Kind, String), Vec<String>> {
    let mut out: BTreeMap<(Kind, String), Vec<String>> = BTreeMap::new();
    let mut open: Option<((Kind, String), &str)> = None;
    for line in significant(text) {
        match &open {
            None => {
                let (key, name) = line.split_once(char::is_whitespace).unwrap_or((&line, ""));
                let block = match key {
                    "face" => Some((Kind::Face, "end")),
                    "animation" => Some((Kind::Animation, "mina")),
                    _ => None,
                };
                if let Some((kind, end)) = block {
                    let id = (kind, name.trim().to_string());
                    out.entry(id.clone()).or_default();
                    open = Some((id, end));
                }
            }
            Some((id, end)) => {
                if line == *end {
                    open = None;
                } else if let Some(b) = out.get_mut(id) {
                    b.push(line);
                }
            }
        }
    }
    out
}

/// What the file at `path` defines, for messages.
pub fn defines(path: &str) -> &'static str {
    if path.ends_with(".trs") {
        "treasure lists"
    } else if path.ends_with(".face") {
        "faces or animations"
    } else {
        "arches"
    }
}

/// What the file at `path` defines, given its text: a request that
/// removes an arch from one file and defines it in another only moves it.
pub fn defined(path: &str, text: &str) -> BTreeSet<(Kind, String)> {
    if path.ends_with(".arc") {
        match cf_formats::parse_as(text, FileKind::Arch) {
            Ok(doc) => arches(&doc).into_keys().map(|n| (Kind::Arch, n)).collect(),
            Err(_) => BTreeSet::new(),
        }
    } else if path.ends_with(".trs") {
        treasure_lists(text)
            .map(|l| l.into_keys().collect())
            .unwrap_or_default()
    } else if path.ends_with(".face") {
        face_blocks(text).into_keys().collect()
    } else {
        BTreeSet::new()
    }
}

/// What the request's files remove or alter together: each file's
/// changes, less what one removes and another (as proposed) defines.
/// `files` are (path, old text, new text), with no old text for a new
/// file. `None` when no file is one the check looks at.
pub fn affected_all(files: &[(&str, Option<&str>, &str)]) -> Option<Vec<Affected>> {
    let mut out: Vec<Affected> = Vec::new();
    let mut any = false;
    for (path, old, new) in files {
        if !checks(path) {
            continue;
        }
        any = true;
        let Some(old) = old else { continue };
        if let Some(a) = affected(path, old, new) {
            for a in a {
                if !out.iter().any(|b| b.kind == a.kind && b.name == a.name) {
                    out.push(a);
                }
            }
        }
    }
    if !any {
        return None;
    }
    let mut moved: BTreeSet<(Kind, String)> = BTreeSet::new();
    for a in out.iter().filter(|a| a.removed) {
        if files
            .iter()
            .any(|(p, _, new)| defined(p, new).contains(&(a.kind, a.name.clone())))
        {
            moved.insert((a.kind, a.name.clone()));
        }
    }
    out.retain(|a| !moved.contains(&(a.kind, a.name.clone())));
    Some(out)
}

/// Whether the check looks at changes to the file at `path`.
pub fn checks(path: &str) -> bool {
    [".arc", ".trs", ".face"].iter().any(|e| path.ends_with(e))
}

/// What a change to the file at `path` removes or alters, from `old` to
/// `new`; `None` for files the check does not look at.
pub fn affected(path: &str, old: &str, new: &str) -> Option<Vec<Affected>> {
    let ext = path.rsplit_once('.').map(|(_, e)| e)?;
    Some(match ext {
        "arc" => affected_arches(old, new),
        "trs" => match (treasure_lists(old), treasure_lists(new)) {
            (Some(a), Some(b)) => compare(&a, &b),
            _ => Vec::new(),
        },
        "face" => compare(&face_blocks(old), &face_blocks(new)),
        _ => return None,
    })
}

/// What the scan looks for: each name of each kind, and whether it is
/// gone.
pub struct Wanted {
    removed: BTreeMap<(Kind, String), bool>,
}

impl Wanted {
    pub fn new(affected: &[Affected]) -> Self {
        Wanted {
            removed: affected
                .iter()
                .map(|a| ((a.kind, a.name.clone()), a.breaks()))
                .collect(),
        }
    }

    fn get(&self, kind: Kind, name: &str) -> Option<bool> {
        self.removed.get(&(kind, name.to_string())).copied()
    }

    /// The names, for `git grep`.
    fn words(&self) -> BTreeSet<String> {
        self.removed.keys().map(|(_, n)| n.clone()).collect()
    }
}

/// What one file uses of what is affected.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Uses {
    /// What it uses: arch names, and other kinds with theirs, such as
    /// `orc (treasure list)`.
    pub names: BTreeSet<String>,
    /// How many uses.
    pub count: usize,
    /// It uses something removed.
    #[serde(skip)]
    pub breaks: bool,
    /// On a map: its `region`, when set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    /// On a map: the tiles (x, y), each once, at most [`MAX_PLACES`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tiles: Vec<(i64, i64)>,
    /// Elsewhere: the line numbers (from 1), at most [`MAX_PLACES`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lines: Vec<usize>,
}

impl Uses {
    /// Counts `name` of `kind` when wanted; returns whether it was.
    fn add(&mut self, wanted: &Wanted, kind: Kind, name: &str) -> bool {
        let Some(removed) = wanted.get(kind, name) else {
            return false;
        };
        self.names.insert(kind.label(name));
        self.count += 1;
        self.breaks |= removed;
        true
    }
}

/// What an object on a map uses: its arch, and attributes naming others.
const MAP_KEYS: &[(&str, Kind)] = &[
    ("other_arch", Kind::Arch),
    ("randomitems", Kind::Treasure),
    ("face", Kind::Face),
    ("animation", Kind::Animation),
];

fn map_uses(o: &Object, tile: (i64, i64), wanted: &Wanted, out: &mut Uses) {
    let mut used = out.add(wanted, Kind::Arch, &o.name);
    for (key, kind) in MAP_KEYS {
        if let Some(v) = o.attr(key) {
            used |= out.add(wanted, *kind, v.trim());
        }
    }
    if used && out.tiles.len() < MAX_PLACES && !out.tiles.contains(&tile) {
        out.tiles.push(tile);
    }
    for i in o.inventory() {
        map_uses(i, tile, wanted, out);
    }
}

/// The uses in a `.face` file: animation frames and `smoothface`. Its
/// `face` and `animation` lines define, not use.
fn face_file_uses(text: &str, wanted: &Wanted, out: &mut Uses) {
    let mut in_animation = false;
    for (n, line) in text.lines().enumerate() {
        let line = line.trim();
        let (key, value) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
        let used = if in_animation {
            if line == "mina" {
                in_animation = false;
                false
            } else if key == "facings" {
                false
            } else {
                out.add(wanted, Kind::Face, line)
            }
        } else if key == "animation" {
            in_animation = true;
            false
        } else if key == "smoothface" {
            out.add(wanted, Kind::Face, value.trim())
        } else {
            false
        };
        if used && out.lines.len() < MAX_PLACES {
            out.lines.push(n + 1);
        }
    }
}

/// The uses of what is `wanted` in the text of the file at `path`, or
/// `None` when it has none.
pub fn uses_in(path: &str, text: &str, wanted: &Wanted) -> Option<Uses> {
    let mut out = Uses::default();
    let map = if text.starts_with("arch map") {
        cf_formats::parse(text).ok().flatten()
    } else {
        None
    };
    if let Some(doc) = map {
        for (k, o) in doc.objects().enumerate() {
            if k == 0 && o.name == "map" {
                out.region = o.attr("region").map(|r| r.trim().to_string());
                continue;
            }
            let tile = (o.int_attr("x", 0), o.int_attr("y", 0));
            map_uses(o, tile, wanted, &mut out);
        }
    } else if path.ends_with(".face") {
        face_file_uses(text, wanted, &mut out);
    } else {
        for (n, line) in text.lines().enumerate() {
            let Some((key, value)) = line.trim().split_once(char::is_whitespace) else {
                continue;
            };
            let Some(kind) = key_kind(key) else {
                continue;
            };
            let mut used = false;
            // Formulae list several: `arch a,b,c`.
            for name in value.split(',').map(str::trim) {
                used |= out.add(wanted, kind, name);
            }
            if used && out.lines.len() < MAX_PLACES {
                out.lines.push(n + 1);
            }
        }
    }
    (out.count > 0).then_some(out)
}

/// A file that uses what is affected.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Row {
    pub file: String,
    /// It uses something removed.
    pub breaks: bool,
    /// In a scan source, not a repository: named, not served.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub external: bool,
    #[serde(flatten)]
    pub uses: Uses,
}

/// Uses in files the reviewer may not read, or in other people's copies:
/// counted, not named.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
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

/// A scan so far: kept with the request, so it goes on where it stopped,
/// and shown to each reader as their access allows ([`Scan::shown`]).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Scan {
    /// Names this scan: a page that has its first rows asks for the rest
    /// only while it is the same scan.
    #[serde(default)]
    pub id: String,
    /// Every file found, readable by the reader or not.
    pub rows: Vec<Row>,
    /// Files checked so far.
    pub scanned: usize,
    /// Files that mention an affected name, to be checked.
    pub total: usize,
    /// Where the next batch starts, when there is more.
    pub next: Option<usize>,
    /// Uses in open copies.
    pub copies: Unnamed,
    /// Files and copies that break, in all (an approval needs a reason).
    pub breaking: usize,
}

/// A scan as one reader sees it.
#[derive(Debug, Clone, Serialize)]
pub struct Shown {
    pub id: String,
    /// Where `rows` start in the reader's list: 0 for all of it, or the
    /// number of rows the page said it had (see [`Shown::since`]).
    pub from: usize,
    pub rows: Vec<Row>,
    pub hidden: Unnamed,
    pub scanned: usize,
    pub total: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<usize>,
    pub copies: Unnamed,
    pub breaking: usize,
}

impl Scan {
    /// The rows the reader may read; the others counted.
    pub fn shown(&self, access: &Access) -> Shown {
        let mut hidden = Unnamed::default();
        let rows = self
            .rows
            .iter()
            .filter(|r| {
                let ok = r.external || access.can(&r.file, Permission::Read);
                if !ok {
                    hidden.add(r.breaks);
                }
                ok
            })
            .cloned()
            .collect();
        Shown {
            id: self.id.clone(),
            from: 0,
            rows,
            hidden,
            scanned: self.scanned,
            total: self.total,
            next: self.next,
            copies: self.copies,
            breaking: self.breaking,
        }
    }
}

impl Shown {
    /// Only the rows after the first `known`, when the page has those of
    /// this scan (`id`); else all of them. A scan only ever adds rows, so
    /// the reader's first `known` rows are the ones the page has.
    pub fn since(mut self, id: Option<&str>, known: usize) -> Self {
        if id == Some(self.id.as_str()) && !self.id.is_empty() && known <= self.rows.len() {
            self.rows.drain(..known);
            self.from = known;
        }
        self
    }
}

impl Scan {
    /// A new, empty scan with an id of its own.
    pub fn started() -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        Scan {
            id: format!("{nanos:x}"),
            ..Scan::default()
        }
    }
}

/// When a batch stops.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// After this many files found …
    pub rows: usize,
    /// … or this long, whichever comes first.
    pub time: Duration,
}

/// A file the request changes, with its proposed text: scanned in place
/// of the version in git.
pub struct Own<'a> {
    pub path: &'a str,
    pub text: &'a str,
}

/// A file's text for scanning. Some maps are Latin-1, not UTF-8: the
/// names looked for are ASCII, so other bytes need not decode exactly.
fn decode(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

/// Where a file to check is.
#[derive(Debug, Clone)]
enum Place {
    /// In a repository (by index) at a commit.
    Repo(usize, String),
    /// In a scan source (by index).
    Source(usize),
}

/// The files that mention any of `words`, sorted (the repositories by
/// mount, then the scan sources), each with the path shown for it.
async fn candidates(
    state: &SharedState,
    words: &BTreeSet<String>,
) -> ApiResult<Vec<(Place, String)>> {
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    let mut out = Vec::new();
    if words.is_empty() {
        return Ok(out);
    }
    let mut repos: Vec<(usize, &crate::repo::Repository)> =
        state.repositories.iter().enumerate().collect();
    repos.sort_by(|a, b| a.1.mount.cmp(&b.1.mount));
    for (k, repo) in repos {
        let head = repo.head().await?;
        let mut files = repo.grep_files(&head, &words).await?;
        files.sort();
        out.extend(
            files
                .into_iter()
                .map(|rel| (Place::Repo(k, head.clone()), rel)),
        );
    }
    for (k, source) in state.scan_sources.iter().enumerate() {
        match crate::repo::grep_dir(&source.path, &words).await {
            Ok(mut files) => {
                files.sort();
                out.extend(files.into_iter().map(|rel| (Place::Source(k), rel)));
            }
            // A source that is gone or unreadable is left out, not fatal.
            Err(e) => tracing::warn!("scan source {}: {e}", source.name),
        }
    }
    Ok(out)
}

/// A fingerprint of what a scan reads: each repository's head. A scan
/// kept with another one starts over.
pub async fn heads(state: &SharedState) -> ApiResult<String> {
    let mut out = String::new();
    for repo in &state.repositories {
        out.push_str(&repo.head().await?);
        out.push(' ');
    }
    Ok(out)
}

/// Checks the files that mention `affected` names, from `scan.next` on,
/// until `limits` (or to the end without them), adding what it finds to
/// `scan`. A new scan (`scanned` 0) checks the request's own files first,
/// as proposed.
pub async fn scan(
    state: &SharedState,
    affected: &[Affected],
    own: &[Own<'_>],
    scan: &mut Scan,
    limits: Option<Limits>,
) -> ApiResult<()> {
    let wanted = Wanted::new(affected);
    let mut files = candidates(state, &wanted.words()).await?;
    // The request's files count as proposed: their own references to what
    // it removes break, and those it drops do not.
    files.retain(|(place, rel)| match place {
        Place::Repo(k, _) => {
            let path = format!("{}/{rel}", state.repositories[*k].mount);
            !own.iter().any(|o| o.path == path)
        }
        Place::Source(_) => true,
    });
    scan.total = files.len() + 1;
    let started = Instant::now();
    let mut pos = scan.next.unwrap_or(scan.scanned).min(scan.total);
    let mut found = 0;
    if pos == 0 {
        for o in own {
            if let Some(uses) = uses_in(o.path, o.text, &wanted) {
                scan.rows.push(Row {
                    file: o.path.to_string(),
                    breaks: uses.breaks,
                    external: false,
                    uses,
                });
                found += 1;
            }
        }
        pos = 1;
    }
    while pos < scan.total {
        if let Some(l) = limits
            && (found >= l.rows || started.elapsed() >= l.time)
        {
            break;
        }
        // A chunk is read with one `git cat-file` per repository in it.
        let chunk = &files[pos - 1..(pos - 1 + CHUNK).min(files.len())];
        let mut i = 0;
        while i < chunk.len() {
            let texts: Vec<(String, bool, Option<String>)> = match &chunk[i].0 {
                Place::Repo(k, head) => {
                    let same = chunk[i..]
                        .iter()
                        .take_while(|c| matches!(&c.0, Place::Repo(j, _) if j == k))
                        .count();
                    let rels: Vec<String> =
                        chunk[i..i + same].iter().map(|c| c.1.clone()).collect();
                    let repo = &state.repositories[*k];
                    let contents = repo.read_many(head, &rels).await?;
                    i += same;
                    rels.into_iter()
                        .zip(contents)
                        .map(|(rel, b)| {
                            (
                                format!("{}/{rel}", repo.mount),
                                false,
                                b.map(|b| decode(&b)),
                            )
                        })
                        .collect()
                }
                Place::Source(k) => {
                    let source = &state.scan_sources[*k];
                    let rel = &chunk[i].1;
                    i += 1;
                    let text = tokio::fs::read(source.path.join(rel))
                        .await
                        .ok()
                        .map(|b| decode(&b));
                    vec![(format!("{}/{rel}", source.name), true, text)]
                }
            };
            for (file, external, text) in texts {
                let Some(text) = text else { continue };
                if let Some(uses) = uses_in(&file, &text, &wanted) {
                    scan.rows.push(Row {
                        file,
                        breaks: uses.breaks,
                        external,
                        uses,
                    });
                    found += 1;
                }
            }
        }
        pos += chunk.len();
    }
    scan.scanned = pos;
    scan.next = (pos < scan.total).then_some(pos);
    Ok(())
}

/// Uses in other people's open copies (and the reviewer's own, which are
/// not shown here either): counted per copy. `own_copies` are the
/// request's.
pub async fn in_copies(
    state: &SharedState,
    affected: &[Affected],
    own_copies: &[i64],
) -> ApiResult<Unnamed> {
    let wanted = Wanted::new(affected);
    let mut out = Unnamed::default();
    if affected.is_empty() {
        return Ok(out);
    }
    let copies: Vec<(i64, String, String)> = sqlx::query_as(
        "SELECT c.id, c.path, v.blob_sha256 FROM copy c
         JOIN copy_version v ON v.copy_id = c.id
         WHERE c.state != 'committed'
           AND v.number = (SELECT MAX(number) FROM copy_version WHERE copy_id = c.id)",
    )
    .fetch_all(&state.store.pool)
    .await?;
    for (id, path, blob) in copies {
        if own_copies.contains(&id) {
            continue;
        }
        let Ok(bytes) = state.store.get_blob(&blob).await else {
            continue;
        };
        let text = decode(&bytes);
        if let Some(uses) = uses_in(&path, &text, &wanted) {
            out.add(uses.breaks);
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

    fn arch(name: &str, removed: bool) -> Affected {
        Affected {
            kind: Kind::Arch,
            name: name.into(),
            removed,
            attributes: vec![],
            via: None,
        }
    }

    fn wanted(list: &[(Kind, &str, bool)]) -> Wanted {
        Wanted::new(
            &list
                .iter()
                .map(|(kind, name, removed)| Affected {
                    kind: *kind,
                    name: name.to_string(),
                    removed: *removed,
                    attributes: vec![],
                    via: None,
                })
                .collect::<Vec<_>>(),
        )
    }

    fn names(list: &[&str]) -> BTreeSet<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn removed_and_changed_arches_are_found() {
        let new = "Object sword\nface sword.111\ndam 6\nend\n\
Object big\nface big.111\nend\nMore\nObject big_2\nx 1\nmove_block all\nend\n\
Object axe\nend\n";
        let mut big = arch("big", false);
        big.attributes = vec!["move_block".into()];
        let mut sword = arch("sword", false);
        sword.attributes = vec!["dam".into()];
        assert_eq!(
            affected("a/w.arc", OLD, new),
            Some(vec![big, arch("dagger", true), sword])
        );
        // Only comments or order changed: nothing.
        let moved = "# Weapons\nObject dagger\nface dagger.111\nend\n\
Object sword\nface sword.111\ndam 4\nend\n\
Object big\nface big.111\nend\nMore\nObject big_2\nx 1\nend\n";
        assert_eq!(affected("a/w.arc", OLD, moved), Some(vec![]));
        // Other files are not checked.
        assert_eq!(affected("maps/a", OLD, moved), None);
    }

    #[test]
    fn removed_and_changed_treasure_lists_are_found() {
        let old = "treasure orc\n\tarch bow\n\t\tchance 30\nend\n\
treasureone coins\n\tarch silvercoin\nend\n\
treasure rat\n\tlist coins\nend\n";
        let new = "# Orcs\ntreasure orc\n    arch bow\n        chance 30\nend\n\
treasureone coins\n\tarch goldcoin\nend\n";
        let found = affected("t/a.trs", old, new).unwrap();
        let got: Vec<_> = found
            .iter()
            .map(|a| (a.kind, a.name.as_str(), a.removed))
            .collect();
        assert_eq!(
            got,
            vec![
                (Kind::Treasure, "coins", false),
                (Kind::Treasure, "rat", true)
            ]
        );
    }

    #[test]
    fn removed_and_changed_faces_and_animations_are_found() {
        let old = "face titan.111\nmagicmap red\nend\n\
animation titan\ntitan.111\ntitan.112\nmina\n\
face old.111\nend\n";
        let new = "face titan.111\nmagicmap blue\nend\n\
animation titan\ntitan.111\ntitan.112\nmina\n";
        let found = affected("m/t.face", old, new).unwrap();
        let got: Vec<_> = found
            .iter()
            .map(|a| (a.kind, a.name.as_str(), a.removed))
            .collect();
        assert_eq!(
            got,
            vec![
                (Kind::Face, "old.111", true),
                (Kind::Face, "titan.111", false)
            ]
        );
    }

    #[test]
    fn uses_on_maps_have_tiles_and_the_region() {
        let map = "arch map\nwidth 4\nheight 4\nregion scorn\nend\n\
arch grass\nx 1\ny 2\nend\n\
arch chest\nx 1\ny 2\narch dagger\nend\nend\n\
arch dagger\nx 3\ny 0\nend\n\
arch altar\nx 0\ny 0\nother_arch sword\nend\n\
arch orc\nx 2\ny 2\nrandomitems orc\nface orc.112\nend\n";
        let w = wanted(&[
            (Kind::Arch, "dagger", false),
            (Kind::Arch, "sword", true),
            (Kind::Treasure, "orc", false),
            (Kind::Face, "orc.112", false),
        ]);
        let u = uses_in("maps/a", map, &w).unwrap();
        assert_eq!(
            u.names,
            names(&["dagger", "orc (treasure list)", "orc.112 (face)", "sword"])
        );
        assert_eq!(u.count, 5);
        assert!(u.breaks);
        assert_eq!(u.region.as_deref(), Some("scorn"));
        assert_eq!(u.tiles, vec![(1, 2), (3, 0), (0, 0), (2, 2)]);
        // The arch orc is not the treasure list orc.
        assert!(uses_in("maps/a", map, &wanted(&[(Kind::Arch, "axe", true)])).is_none());
        // A name that only starts like a used one is not a use.
        assert!(uses_in("maps/a", map, &wanted(&[(Kind::Arch, "dag", true)])).is_none());
    }

    #[test]
    fn uses_elsewhere_have_lines() {
        let treasure = "treasure weapons\narch dagger\nchance 10\nmore\nlist coins\nend\n";
        let w = wanted(&[
            (Kind::Arch, "dagger", false),
            (Kind::Treasure, "coins", true),
        ]);
        let u = uses_in("t/w.trs", treasure, &w).unwrap();
        assert_eq!((u.count, u.lines.clone(), u.breaks), (2, vec![2, 5], true));
        let formula = "Object recipe\narch dagger, sword\nend\n";
        let w = wanted(&[(Kind::Arch, "dagger", false), (Kind::Arch, "sword", false)]);
        let u = uses_in("f/formulae", formula, &w).unwrap();
        assert_eq!((u.count, u.lines, u.breaks), (2, vec![2], false));
        // Defining an arch is not using it.
        let w = wanted(&[(Kind::Arch, "dagger", true)]);
        assert!(uses_in("a/d.arc", "Object dagger\nend\n", &w).is_none());
        // An arch's face and animation are uses.
        let w = wanted(&[
            (Kind::Face, "titan.111", true),
            (Kind::Animation, "titan", false),
        ]);
        let u = uses_in(
            "a/t.arc",
            "Object titan\nface titan.111\nanimation titan\nend\n",
            &w,
        )
        .unwrap();
        assert_eq!((u.count, u.lines), (2, vec![2, 3]));
    }

    #[test]
    fn uses_in_face_files_are_frames_and_smoothfaces() {
        let text = "face grass.111\nsmoothface grass_S.111\nend\n\
animation flame\nfacings 2\nflame.111\ngrass_S.111\nmina\n";
        let w = wanted(&[
            (Kind::Face, "grass_S.111", true),
            (Kind::Face, "grass.111", true),
        ]);
        let u = uses_in("f/g.face", text, &w).unwrap();
        // Its own `face grass.111` defines it.
        assert_eq!((u.count, u.lines), (2, vec![2, 7]));
    }

    #[test]
    fn arches_are_affected_through_their_faces_and_lists() {
        use crate::archindex::ArchInfo;
        let mut arches = BTreeMap::new();
        let info = |face: Option<&str>, items: Option<&str>| ArchInfo {
            face: face.map(String::from),
            randomitems: items.map(String::from),
            ..ArchInfo::default()
        };
        arches.insert("titan".to_string(), info(Some("titan.111"), None));
        arches.insert("orc".to_string(), info(Some("orc.111"), Some("orc")));
        arches.insert("rock".to_string(), info(Some("rock.111"), None));
        let affected = vec![
            Affected {
                kind: Kind::Face,
                name: "titan.111".into(),
                removed: true,
                attributes: vec![],
                via: None,
            },
            Affected {
                kind: Kind::Treasure,
                name: "orc".into(),
                removed: false,
                attributes: vec![],
                via: None,
            },
        ];
        let found = through_arches(&affected, &arches);
        let got: Vec<_> = found
            .iter()
            .map(|a| {
                (
                    a.name.as_str(),
                    a.breaks(),
                    a.via.as_ref().unwrap().name.as_str(),
                )
            })
            .collect();
        assert_eq!(
            got,
            vec![("orc", false, "orc"), ("titan", true, "titan.111")]
        );
        // A map holding a titan breaks.
        let mut all = affected.clone();
        all.extend(found);
        let w = Wanted::new(&all);
        let u = uses_in("maps/a", "arch map\nend\narch titan\nx 1\nend\n", &w).unwrap();
        assert!(u.breaks);
        assert_eq!(u.tiles, vec![(1, 0)]);
    }

    #[test]
    fn latin_1_maps_are_scanned_too() {
        let map = b"arch map\nname Caf\xe9\nend\narch grass\nx 1\nend\n";
        let w = wanted(&[(Kind::Arch, "grass", false)]);
        let u = uses_in("maps/c", &decode(map), &w).unwrap();
        assert_eq!(u.tiles, vec![(1, 0)]);
    }

    #[test]
    fn an_arch_moved_to_another_file_is_not_removed() {
        let old_a = "Object sword\nface sword.111\nend\nObject axe\nface axe.111\nend\n";
        let new_a = "Object axe\nface axe.111\nend\n";
        let new_b = "Object sword\nface sword.111\nend\n";
        let got = affected_all(&[
            ("arch/a.arc", Some(old_a), new_a),
            ("arch/b.arc", None, new_b),
        ])
        .unwrap();
        assert!(got.is_empty(), "{got:?}");
        // Without the new file, it is gone.
        let got = affected_all(&[("arch/a.arc", Some(old_a), new_a)]).unwrap();
        assert_eq!(got, vec![arch("sword", true)]);
        // Maps alone are not checked.
        assert!(affected_all(&[("maps/x", Some("a"), "b")]).is_none());
    }
}
