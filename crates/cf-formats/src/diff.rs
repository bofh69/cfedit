//! Structural diffs: what changed between two versions of a map (header
//! attributes, and objects tile by tile) or of an arch file (arch by arch).
//! The text diff comes from git; this says what it means.

use crate::{Document, Field, FileKind, Item, Object, content};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

/// One attribute that differs. `None` is a missing attribute.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AttrChange {
    pub key: String,
    pub from: Option<String>,
    pub to: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Change {
    Added,
    Removed,
    /// Its attributes or inventory changed, it moved in the stack, or
    /// (with none of these) only the layout of its lines changed.
    Changed,
}

/// A comment that was added or removed (one that changed is both).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CommentChange {
    pub change: Change,
    /// The whole line, with its `#`.
    pub text: String,
}

/// An object that was added, removed or changed.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ObjectChange {
    pub change: Change,
    pub arch: String,
    /// Its `name`, when it has one (in the newer version, if both do).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// For a changed object: the attributes that differ. For an added or
    /// removed one: all of them, from [`diff_detailed`] only.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub attrs: Vec<AttrChange>,
    /// The comments in it that were added or removed, from
    /// [`diff_detailed`] only.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub comments: Vec<CommentChange>,
    /// For a changed object: what changed in its inventory. For an added or
    /// removed one: all of it, from [`diff_detailed`] only.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub inventory: Vec<ObjectChange>,
    /// For a changed object: it is the same, but moved in the stack.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub moved: bool,
}

/// The changes on one map tile, in stack order (bottom first).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TileChange {
    pub x: i64,
    pub y: i64,
    pub objects: Vec<ObjectChange>,
}

/// What changed in a map or an arch file.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum StructureDiff {
    Map {
        /// The header's attributes, `msg` and `maplore` included.
        header: Vec<AttrChange>,
        /// Tiles with changes, by row and then column.
        tiles: Vec<TileChange>,
    },
    Arch {
        /// Arches (and parts) that changed, in the newer file's order;
        /// removed ones last.
        arches: Vec<ObjectChange>,
    },
}

/// An object's attributes and text blocks, by key, without the keys in
/// `skip`. A key given twice keeps its first value.
fn attr_map(o: &Object, skip: &[&str]) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for f in &o.body {
        let (key, value) = match f {
            Field::Attr { key, value, .. } => (key, value.clone().unwrap_or_default()),
            Field::Block { key, lines, .. } => (
                key,
                lines
                    .iter()
                    .map(|l| content(l))
                    .collect::<Vec<_>>()
                    .join("\n"),
            ),
            _ => continue,
        };
        if !skip.contains(&key.as_str()) {
            out.entry(key.clone()).or_insert(value);
        }
    }
    out
}

fn attr_changes(a: &Object, b: &Object, skip: &[&str]) -> Vec<AttrChange> {
    let (a, b) = (attr_map(a, skip), attr_map(b, skip));
    let mut keys: Vec<&String> = a.keys().chain(b.keys()).collect();
    keys.sort();
    keys.dedup();
    keys.into_iter()
        .filter(|k| a.get(*k) != b.get(*k))
        .map(|k| AttrChange {
            key: k.clone(),
            from: a.get(k).cloned(),
            to: b.get(k).cloned(),
        })
        .collect()
}

/// How a diff is made, and what it noticed on the way.
struct Differ {
    /// List the contents of added and removed objects, and look for
    /// changes that the result does not show.
    detailed: bool,
    /// Something changed that the result does not show.
    hidden: bool,
}

impl Differ {
    /// Notes a change that the result does not show, if `f` finds one.
    fn hides(&mut self, f: impl FnOnce() -> bool) {
        if self.detailed && !self.hidden {
            self.hidden = f();
        }
    }

    /// What changed between two lists of comments, for a detailed diff.
    fn comments(&self, a: &[&str], b: &[&str]) -> CommentDiff {
        if self.detailed {
            comment_diff(a, b)
        } else {
            CommentDiff::default()
        }
    }
}

/// An added or removed object. `skip`: attributes shown some other way.
fn whole(d: &mut Differ, change: Change, o: &Object, skip: &[&str]) -> ObjectChange {
    let mut out = ObjectChange {
        change,
        arch: o.name.clone(),
        name: o.attr("name").map(str::to_string),
        attrs: Vec::new(),
        comments: Vec::new(),
        inventory: Vec::new(),
        moved: false,
    };
    if d.detailed {
        d.hides(|| has_unlisted_lines(o));
        out.attrs = attr_map(o, skip)
            .into_iter()
            .map(|(key, value)| match change {
                Change::Removed => AttrChange {
                    key,
                    from: Some(value),
                    to: None,
                },
                _ => AttrChange {
                    key,
                    from: None,
                    to: Some(value),
                },
            })
            .collect();
        out.comments = comments(o)
            .into_iter()
            .map(|text| CommentChange {
                change,
                text: text.to_string(),
            })
            .collect();
        out.inventory = o.inventory().map(|i| whole(d, change, i, &[])).collect();
    }
    out
}

/// A comment (or other text that is not understood), without its line
/// ending; `None` for a blank line.
fn comment(raw: &str) -> Option<&str> {
    (!raw.trim().is_empty()).then(|| content(raw))
}

/// The comments in an object, without those in its inventory.
fn comments(o: &Object) -> Vec<&str> {
    o.body
        .iter()
        .filter_map(|f| match f {
            Field::Raw(raw) => comment(raw),
            _ => None,
        })
        .collect()
}

/// The comments outside objects.
fn stray_comments(doc: &Document) -> Vec<&str> {
    doc.items
        .iter()
        .filter_map(|i| match i {
            Item::Raw(raw) => comment(raw),
            _ => None,
        })
        .collect()
}

/// What changed between two lists of comments.
#[derive(Default)]
struct CommentDiff {
    changes: Vec<CommentChange>,
    /// Which comments of the old and of the new list are in `changes`.
    gone: BTreeSet<usize>,
    new: BTreeSet<usize>,
}

fn comment_diff(a: &[&str], b: &[&str]) -> CommentDiff {
    let mut out = CommentDiff::default();
    let pre = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let (n, m) = (a.len() - pre, b.len() - pre);
    // Longest common subsequence of the rest; none when it is too big.
    let close = n.saturating_mul(m) <= MAX_LCS;
    let mut len = vec![0u32; if close { (n + 1) * (m + 1) } else { 0 }];
    let at = |i: usize, j: usize| i * (m + 1) + j;
    if close {
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                len[at(i, j)] = if a[pre + i] == b[pre + j] {
                    len[at(i + 1, j + 1)] + 1
                } else {
                    len[at(i + 1, j)].max(len[at(i, j + 1)])
                };
            }
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < n || j < m {
        if close && i < n && j < m && a[pre + i] == b[pre + j] {
            i += 1;
            j += 1;
        } else if i < n && (j == m || !close || len[at(i + 1, j)] >= len[at(i, j + 1)]) {
            out.gone.insert(pre + i);
            out.changes.push(CommentChange {
                change: Change::Removed,
                text: a[pre + i].to_string(),
            });
            i += 1;
        } else {
            out.new.insert(pre + j);
            out.changes.push(CommentChange {
                change: Change::Added,
                text: b[pre + j].to_string(),
            });
            j += 1;
        }
    }
    out
}

/// Counts comments as they come, to leave out those that are `listed`.
struct Unlisted<'a> {
    listed: &'a BTreeSet<usize>,
    next: usize,
}

impl<'a> Unlisted<'a> {
    fn new(listed: &'a BTreeSet<usize>) -> Self {
        Unlisted { listed, next: 0 }
    }

    /// Whether this line is not in the list of changes.
    fn keep(&mut self, raw: &str) -> bool {
        if comment(raw).is_none() {
            return true;
        }
        self.next += 1;
        !self.listed.contains(&(self.next - 1))
    }
}

/// Whether an object has an attribute given twice, which its list of
/// attributes does not show.
fn has_unlisted_lines(o: &Object) -> bool {
    let mut keys = BTreeSet::new();
    o.body.iter().any(|f| match f {
        Field::Attr { key, .. } | Field::Block { key, .. } => !keys.insert(key),
        Field::Raw(_) | Field::Inventory(_) => false,
    })
}

/// Whether two versions of an object differ in more than the attributes in
/// `attrs`, the comments in `comments` and what is in their inventories: in
/// the order or spacing of lines, or an attribute given twice.
fn differs_otherwise(a: &Object, b: &Object, attrs: &[AttrChange], comments: &CommentDiff) -> bool {
    let listed: BTreeSet<&str> = attrs.iter().map(|c| c.key.as_str()).collect();
    let count = |o: &Object| o.inventory().count();
    let same_count = count(a) == count(b);
    let rest = |o: &Object, listed_comments: &BTreeSet<usize>| {
        let mut unlisted = Unlisted::new(listed_comments);
        let (mut out, mut seen) = (vec![o.head.clone()], BTreeSet::new());
        let (mut odd, mut inventory) = (false, false);
        for f in &o.body {
            match f {
                Field::Attr { key, .. } | Field::Block { key, .. }
                    if listed.contains(key.as_str()) =>
                {
                    // Only its first value is in `attrs`.
                    odd |= !seen.insert(key.clone());
                }
                Field::Raw(raw) if !unlisted.keep(raw) => continue,
                Field::Attr { raw, .. } | Field::Raw(raw) => out.push(raw.clone()),
                Field::Block {
                    start, lines, end, ..
                } => {
                    out.push(start.clone());
                    out.extend(lines.iter().cloned());
                    out.push(end.clone());
                }
                Field::Inventory(_) => {
                    inventory = true;
                    if same_count {
                        out.push(String::new());
                    }
                    continue;
                }
            }
            // Its place among the inventory's objects cannot be compared.
            odd |= inventory && !same_count;
        }
        out.push(o.end.clone());
        (out, odd)
    };
    let ((ra, odd_a), (rb, odd_b)) = (rest(a, &comments.gone), rest(b, &comments.new));
    odd_a || odd_b || ra != rb
}

fn changed(d: &mut Differ, a: &Object, b: &Object, skip: &[&str]) -> ObjectChange {
    let ia: Vec<&Object> = a.inventory().collect();
    let ib: Vec<&Object> = b.inventory().collect();
    let attrs = attr_changes(a, b, skip);
    let comments = d.comments(&comments(a), &comments(b));
    d.hides(|| differs_otherwise(a, b, &attrs, &comments));
    ObjectChange {
        change: Change::Changed,
        arch: b.name.clone(),
        name: b.attr("name").or(a.attr("name")).map(str::to_string),
        attrs,
        comments: comments.changes,
        inventory: sequence(d, &ia, &ib, &[]),
        moved: false,
    }
}

/// Above this many pairs of objects, two stacks are not compared closely.
const MAX_LCS: usize = 1_000_000;

/// The changes between two stacks of objects: the longest run of objects
/// kept as they were is unchanged; of the rest, an object removed and one
/// added with the same arch are one changed object. `skip`: attributes that
/// an added or removed object does not list.
fn sequence(d: &mut Differ, a: &[&Object], b: &[&Object], skip: &[&str]) -> Vec<ObjectChange> {
    let ta: Vec<String> = a.iter().map(|o| o.to_text()).collect();
    let tb: Vec<String> = b.iter().map(|o| o.to_text()).collect();
    // The same objects at the start and the end are unchanged.
    let pre = ta.iter().zip(&tb).take_while(|(x, y)| x == y).count();
    let post = ta[pre..]
        .iter()
        .rev()
        .zip(tb[pre..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let (n, m) = (ta.len() - post, tb.len() - post);
    let (mut gone, mut new) = (Vec::new(), Vec::new());
    // Objects that kept their place, or changed: where in `b` and in `a`.
    let mut pairs: Vec<(usize, usize)> = (0..pre).map(|i| (i, i)).collect();
    pairs.extend((0..post).map(|k| (m + k, n + k)));
    if (n - pre) * (m - pre) > MAX_LCS {
        // Too big to compare closely: what is left is removed and added.
        gone.extend(pre..n);
        new.extend(pre..m);
    } else {
        // Longest common subsequence of what is left.
        let w = m - pre + 1;
        let mut len = vec![0u32; (n - pre + 1) * w];
        let at = |i: usize, j: usize| (i - pre) * w + (j - pre);
        for i in (pre..n).rev() {
            for j in (pre..m).rev() {
                len[at(i, j)] = if ta[i] == tb[j] {
                    len[at(i + 1, j + 1)] + 1
                } else {
                    len[at(i + 1, j)].max(len[at(i, j + 1)])
                };
            }
        }
        let (mut i, mut j) = (pre, pre);
        while i < n || j < m {
            if i < n && j < m && ta[i] == tb[j] {
                pairs.push((j, i));
                i += 1;
                j += 1;
            } else if j < m && (i == n || len[at(i, j + 1)] >= len[at(i + 1, j)]) {
                new.push(j);
                j += 1;
            } else {
                gone.push(i);
                i += 1;
            }
        }
    }
    let mut out = Vec::new();
    let mut paired = vec![false; gone.len()];
    // The removed objects of each arch, in order.
    let mut by_arch: BTreeMap<&str, std::collections::VecDeque<usize>> = BTreeMap::new();
    for (k, &i) in gone.iter().enumerate() {
        by_arch.entry(a[i].name.as_str()).or_default().push_back(k);
    }
    for &j in &new {
        let k = by_arch
            .get_mut(b[j].name.as_str())
            .and_then(|q| q.pop_front());
        match k {
            Some(k) => {
                paired[k] = true;
                let mut c = changed(d, a[gone[k]], b[j], &["x", "y"]);
                c.moved = ta[gone[k]] == tb[j];
                if !c.moved {
                    pairs.push((j, gone[k]));
                }
                out.push(c);
            }
            None => out.push(whole(d, Change::Added, b[j], skip)),
        }
    }
    for (k, &i) in gone.iter().enumerate() {
        if !paired[k] {
            out.push(whole(d, Change::Removed, a[i], skip));
        }
    }
    // An object that changed and also moved in the stack is only listed as
    // changed.
    d.hides(|| {
        pairs.sort_unstable();
        !pairs.is_sorted_by_key(|p| p.1)
    });
    out
}

fn tiles(doc: &Document) -> BTreeMap<(i64, i64), Vec<&Object>> {
    let mut out: BTreeMap<(i64, i64), Vec<&Object>> = BTreeMap::new();
    for o in doc.objects().skip(1) {
        // Keyed by row first, so tiles come out row by row.
        out.entry((o.int_attr("y", 0), o.int_attr("x", 0)))
            .or_default()
            .push(o);
    }
    out
}

/// The tiles in the order the file has them, without those not in `other`.
fn tile_order(doc: &Document, other: &BTreeMap<(i64, i64), Vec<&Object>>) -> Vec<(i64, i64)> {
    let mut out: Vec<(i64, i64)> = doc
        .objects()
        .skip(1)
        .map(|o| (o.int_attr("y", 0), o.int_attr("x", 0)))
        .filter(|k| other.contains_key(k))
        .collect();
    out.dedup();
    out
}

/// The lines outside objects (comments, blank lines, stray text), each with
/// the number of objects before it when `placed`. Not the comments in
/// `listed`.
fn stray_lines<'a>(
    doc: &'a Document,
    placed: bool,
    listed: &BTreeSet<usize>,
) -> Vec<(usize, &'a str)> {
    let mut unlisted = Unlisted::new(listed);
    let (mut before, mut out) = (0, Vec::new());
    for item in &doc.items {
        match item {
            Item::Object(_) => before += 1,
            Item::Raw(raw) if !unlisted.keep(raw) => {}
            Item::More(raw) | Item::Raw(raw) => out.push((if placed { before } else { 0 }, &**raw)),
        }
    }
    out
}

/// `stray`: what changed in the comments outside objects. Also gives what
/// changed in the header's comments.
fn diff_maps(
    d: &mut Differ,
    a: &Document,
    b: &Document,
    stray: &CommentDiff,
) -> (StructureDiff, Vec<CommentChange>) {
    let mut header_comments = Vec::new();
    let header = match (a.objects().next(), b.objects().next()) {
        (Some(ha), Some(hb)) => {
            let attrs = attr_changes(ha, hb, &[]);
            let comments = d.comments(&comments(ha), &comments(hb));
            d.hides(|| {
                differs_otherwise(ha, hb, &attrs, &comments)
                    // Nothing says what changed in a header's inventory.
                    || !ha.inventory().eq(hb.inventory())
            });
            header_comments = comments.changes;
            attrs
        }
        (Some(h), None) if d.detailed => {
            d.hides(|| h.inventory().next().is_some());
            let h = whole(d, Change::Removed, h, &[]);
            header_comments = h.comments;
            h.attrs
        }
        (None, Some(h)) if d.detailed => {
            d.hides(|| h.inventory().next().is_some());
            let h = whole(d, Change::Added, h, &[]);
            header_comments = h.comments;
            h.attrs
        }
        _ => Vec::new(),
    };
    let (ta, tb) = (tiles(a), tiles(b));
    d.hides(|| {
        let placed = a.objects().count() == b.objects().count();
        tile_order(a, &tb) != tile_order(b, &ta)
            || stray_lines(a, placed, &stray.gone) != stray_lines(b, placed, &stray.new)
    });
    let mut keys: Vec<&(i64, i64)> = ta.keys().chain(tb.keys()).collect();
    keys.sort();
    keys.dedup();
    let tiles = keys
        .into_iter()
        .filter_map(|k| {
            let none = Vec::new();
            let objects = sequence(
                d,
                ta.get(k).unwrap_or(&none),
                tb.get(k).unwrap_or(&none),
                &["x", "y"],
            );
            (!objects.is_empty()).then_some(TileChange {
                x: k.1,
                y: k.0,
                objects,
            })
        })
        .collect();
    (StructureDiff::Map { header, tiles }, header_comments)
}

/// The arches of a file in order, each with the lines before it (comments,
/// `More`), then any lines after the last. Arches not in `other` are left
/// out, with the `More` and blank lines before them. `None` when an arch is
/// there twice, as only the first is compared. Not the comments in `listed`.
fn arch_order<'a>(
    doc: &'a Document,
    other: &BTreeSet<&str>,
    listed: &BTreeSet<usize>,
) -> Option<Vec<&'a str>> {
    let mut unlisted = Unlisted::new(listed);
    let (mut out, mut before, mut seen) = (Vec::new(), Vec::new(), BTreeSet::new());
    for item in &doc.items {
        match item {
            Item::Raw(raw) if !unlisted.keep(raw) => {}
            Item::More(raw) | Item::Raw(raw) => before.push((item, raw.as_str())),
            Item::Object(o) => {
                if !seen.insert(o.name.as_str()) {
                    return None;
                }
                let kept = other.contains(o.name.as_str());
                out.extend(before.drain(..).filter_map(|(item, raw)| {
                    let implied = matches!(item, Item::More(_)) || raw.trim().is_empty();
                    (kept || !implied).then_some(raw)
                }));
                if kept {
                    out.push(&o.name);
                }
            }
        }
    }
    out.extend(before.into_iter().map(|(_, raw)| raw));
    Some(out)
}

fn diff_arches(d: &mut Differ, a: &Document, b: &Document, stray: &CommentDiff) -> StructureDiff {
    d.hides(|| {
        let na: BTreeSet<&str> = a.objects().map(|o| o.name.as_str()).collect();
        let nb: BTreeSet<&str> = b.objects().map(|o| o.name.as_str()).collect();
        match (
            arch_order(a, &nb, &stray.gone),
            arch_order(b, &na, &stray.new),
        ) {
            (Some(x), Some(y)) => x != y,
            _ => true,
        }
    });
    let mut old: BTreeMap<&str, &Object> = BTreeMap::new();
    for o in a.objects() {
        old.entry(o.name.as_str()).or_insert(o);
    }
    let mut seen = BTreeSet::new();
    let mut arches = Vec::new();
    for o in b.objects() {
        if !seen.insert(o.name.as_str()) {
            continue;
        }
        match old.get(o.name.as_str()) {
            None => arches.push(whole(d, Change::Added, o, &[])),
            Some(p) if p.to_text() != o.to_text() => {
                let c = changed(d, p, o, &[]);
                // Only blank lines (or comments, when not detailed)
                // changed: nothing to say.
                if !c.attrs.is_empty() || !c.comments.is_empty() || !c.inventory.is_empty() {
                    arches.push(c);
                }
            }
            Some(_) => {}
        }
    }
    for o in a.objects() {
        if !seen.contains(o.name.as_str()) {
            seen.insert(o.name.as_str());
            arches.push(whole(d, Change::Removed, o, &[]));
        }
    }
    StructureDiff::Arch { arches }
}

/// What changed from `a` to `b`, when both are maps or both arch files.
/// A missing side (the file was added or deleted) counts as empty.
pub fn diff(a: Option<&Document>, b: Option<&Document>) -> Option<StructureDiff> {
    run(a, b, false).map(|d| d.structure)
}

/// A diff that is shown by itself, without the text diff beside it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetailedDiff {
    /// As from [`diff`], but added and removed objects (and the header of
    /// an added or removed map) list their attributes and inventory, and
    /// objects list the comments in them that changed.
    pub structure: StructureDiff,
    /// The comments that changed in a map's header.
    pub header_comments: Vec<CommentChange>,
    /// The comments that changed outside objects.
    pub comments: Vec<CommentChange>,
    /// Whether all this shows every change. It does not when the order or
    /// spacing of lines, line endings, an attribute or arch given twice, or
    /// the order of arches or tiles in the file changed. Never counted are
    /// where in its stack an added or removed object is, the order of the
    /// lines in it, and where an added or removed comment is.
    pub complete: bool,
}

/// Like [`diff`], for use without a text diff: see [`DetailedDiff`].
pub fn diff_detailed(a: Option<&Document>, b: Option<&Document>) -> Option<DetailedDiff> {
    run(a, b, true)
}

/// Whether a file has CRLF line endings, LF ones, and one on its last line.
fn line_endings(doc: &Document) -> (bool, bool, bool) {
    let text = doc.to_text();
    let crlf = text.matches("\r\n").count();
    let all = text.matches('\n').count();
    (crlf > 0, crlf < all, text.ends_with('\n'))
}

fn run(a: Option<&Document>, b: Option<&Document>, detailed: bool) -> Option<DetailedDiff> {
    let kind = b.or(a)?.kind;
    if a.is_some_and(|d| d.kind != kind) {
        return None;
    }
    let mut d = Differ {
        detailed,
        hidden: false,
    };
    if let (Some(a), Some(b)) = (a, b) {
        d.hides(|| line_endings(a) != line_endings(b));
    }
    let empty = Document {
        kind,
        items: Vec::new(),
        newline: "\n",
    };
    let (a, b) = (a.unwrap_or(&empty), b.unwrap_or(&empty));
    let stray = d.comments(&stray_comments(a), &stray_comments(b));
    let (structure, header_comments) = match kind {
        FileKind::Map => diff_maps(&mut d, a, b, &stray),
        FileKind::Arch => (diff_arches(&mut d, a, b, &stray), Vec::new()),
    };
    Some(DetailedDiff {
        structure,
        header_comments,
        comments: stray.changes,
        complete: !d.hidden,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(text: &str) -> Document {
        crate::parse(text).unwrap().unwrap()
    }

    const MAP: &str = "arch map\nname A\nwidth 3\nheight 3\nend\n\
        arch floor\nx 1\ny 1\nend\n\
        arch orc\nx 1\ny 1\nhp 5\nend\n\
        arch wall\nx 2\ny 0\nend\n";

    #[test]
    fn unchanged_map_has_no_changes() {
        let d = diff(Some(&doc(MAP)), Some(&doc(MAP))).unwrap();
        assert_eq!(
            d,
            StructureDiff::Map {
                header: vec![],
                tiles: vec![]
            }
        );
    }

    #[test]
    fn map_changes_by_tile() {
        let b = "arch map\nname B\nwidth 3\nheight 3\nend\n\
            arch floor\nx 1\ny 1\nend\n\
            arch orc\nx 1\ny 1\nhp 7\nname Grok\nend\n\
            arch chest\nx 1\ny 1\narch sword\nend\nend\n\
            arch wall\nx 0\ny 2\nend\n";
        let StructureDiff::Map { header, tiles } = diff(Some(&doc(MAP)), Some(&doc(b))).unwrap()
        else {
            panic!()
        };
        assert_eq!(
            header,
            vec![AttrChange {
                key: "name".into(),
                from: Some("A".into()),
                to: Some("B".into())
            }]
        );
        // Row 0 before row 1 before row 2.
        let at: Vec<(i64, i64)> = tiles.iter().map(|t| (t.x, t.y)).collect();
        assert_eq!(at, vec![(2, 0), (1, 1), (0, 2)]);
        assert_eq!(tiles[0].objects[0].change, Change::Removed);
        let orc = &tiles[1].objects[0];
        assert_eq!(orc.change, Change::Changed);
        assert_eq!(orc.name.as_deref(), Some("Grok"));
        let keys: Vec<&str> = orc.attrs.iter().map(|a| a.key.as_str()).collect();
        assert_eq!(keys, vec!["hp", "name"]);
        assert_eq!(tiles[1].objects[1].change, Change::Added);
        assert_eq!(tiles[1].objects[1].arch, "chest");
        assert_eq!(tiles[2].objects[0].change, Change::Added);
    }

    #[test]
    fn inventory_and_msg_changes() {
        let a = doc(
            "arch map\nend\narch chest\nx 0\ny 0\narch sword\nend\nend\n\
             arch sign\nx 1\ny 0\nmsg\nHello\nendmsg\nend\n",
        );
        let b = doc(
            "arch map\nend\narch chest\nx 0\ny 0\narch sword\nmagic 2\nend\nend\n\
             arch sign\nx 1\ny 0\nmsg\nGoodbye\nendmsg\nend\n",
        );
        let StructureDiff::Map { tiles, .. } = diff(Some(&a), Some(&b)).unwrap() else {
            panic!()
        };
        let chest = &tiles[0].objects[0];
        assert!(chest.attrs.is_empty());
        assert_eq!(chest.inventory[0].arch, "sword");
        assert_eq!(chest.inventory[0].attrs[0].key, "magic");
        assert_eq!(tiles[1].objects[0].attrs[0].to.as_deref(), Some("Goodbye"));
    }

    #[test]
    fn restacking_is_a_change_without_attributes() {
        let a = doc("arch map\nend\narch a\nx 0\ny 0\nend\narch b\nx 0\ny 0\nend\n");
        let b = doc("arch map\nend\narch b\nx 0\ny 0\nend\narch a\nx 0\ny 0\nend\n");
        let StructureDiff::Map { tiles, .. } = diff(Some(&a), Some(&b)).unwrap() else {
            panic!()
        };
        assert_eq!(tiles[0].objects.len(), 1);
        assert_eq!(tiles[0].objects[0].change, Change::Changed);
        assert!(tiles[0].objects[0].attrs.is_empty());
        assert!(tiles[0].objects[0].moved);
    }

    #[test]
    fn reordered_lines_are_a_change_that_did_not_move() {
        let a = doc("arch map\nend\narch a\nx 0\ny 0\nhp 1\nend\n");
        let b = doc("arch map\nend\narch a\nhp 1\nx 0\ny 0\nend\n");
        let StructureDiff::Map { tiles, .. } = diff(Some(&a), Some(&b)).unwrap() else {
            panic!()
        };
        let o = &tiles[0].objects[0];
        assert_eq!(o.change, Change::Changed);
        assert!(o.attrs.is_empty() && !o.moved);
    }

    #[test]
    fn huge_stacks_are_compared_without_a_table() {
        let stack = |n: usize, hp: &str| {
            let mut t = String::from("arch map\nend\n");
            for i in 0..n {
                t += &format!("arch a\nhp {i}{hp}\nend\n");
            }
            doc(&t)
        };
        // Every object differs: 3000 × 3000 pairs, more than MAX_LCS.
        let StructureDiff::Map { tiles, .. } =
            diff(Some(&stack(3000, "")), Some(&stack(3000, "0"))).unwrap()
        else {
            panic!()
        };
        assert_eq!(tiles[0].objects.len(), 3000);
        assert!(tiles[0].objects.iter().all(|o| o.change == Change::Changed));
        // Only the middle differs: the rest is trimmed first.
        let a = stack(5000, "");
        let mut b = stack(5000, "");
        if let Some(o) = b.objects_mut().nth(2500) {
            o.set_attr("hp", "x", "\n");
        }
        let StructureDiff::Map { tiles, .. } = diff(Some(&a), Some(&b)).unwrap() else {
            panic!()
        };
        assert_eq!(tiles[0].objects.len(), 1);
    }

    #[test]
    fn arch_changes() {
        let a = doc("Object a\nhp 1\nend\nObject b\nend\n# c\nObject c\nend\n");
        let b = doc("Object a\nhp 2\nend\nObject c\nend\nObject d\nend\n");
        let StructureDiff::Arch { arches } = diff(Some(&a), Some(&b)).unwrap() else {
            panic!()
        };
        let got: Vec<(&str, Change)> = arches.iter().map(|c| (c.arch.as_str(), c.change)).collect();
        assert_eq!(
            got,
            vec![
                ("a", Change::Changed),
                ("d", Change::Added),
                ("b", Change::Removed)
            ]
        );
    }

    #[test]
    fn a_new_file_is_all_added() {
        let StructureDiff::Map { header, tiles } = diff(None, Some(&doc(MAP))).unwrap() else {
            panic!()
        };
        assert!(header.is_empty());
        assert_eq!(tiles.len(), 2);
        assert!(diff(None, None).is_none());
        assert!(diff(Some(&doc(MAP)), Some(&doc("Object a\nend\n"))).is_none());
    }

    fn detailed(a: &str, b: &str) -> DetailedDiff {
        diff_detailed(Some(&doc(a)), Some(&doc(b))).unwrap()
    }

    #[test]
    fn detailed_lists_what_an_added_object_holds() {
        let b = format!("{MAP}arch chest\nx 2\ny 2\nhp 9\narch sword\nmagic 2\nend\nend\n");
        let d = detailed(MAP, &b);
        assert!(d.complete);
        let StructureDiff::Map { tiles, .. } = &d.structure else {
            panic!()
        };
        let chest = &tiles[0].objects[0];
        // The tile says where it is.
        let keys: Vec<&str> = chest.attrs.iter().map(|a| a.key.as_str()).collect();
        assert_eq!(keys, vec!["hp"]);
        assert_eq!(chest.inventory[0].attrs[0].to.as_deref(), Some("2"));
        // An added map lists its header.
        let d = diff_detailed(None, Some(&doc(MAP))).unwrap();
        let StructureDiff::Map { header, tiles } = d.structure else {
            panic!()
        };
        assert_eq!((header.len(), tiles.len()), (3, 2));
        assert!(d.complete);
    }

    #[test]
    fn detailed_is_complete_for_ordinary_edits() {
        for (from, to) in [
            ("hp 5", "hp 7"),
            ("hp 5\n", ""),
            ("arch orc\nx 1\ny 1\nhp 5\nend\n", ""),
            ("name A", "name B"),
            ("hp 5\n", "hp 5\narch sword\nend\n"),
            ("hp 5\n", "hp 7\n# strong\n"),
            ("name A\n", "# the cave\nname A\n"),
            ("arch wall", "# a wall\narch wall"),
            ("hp 5\n", "msg\nHi\nendmsg\nhp 5\n"),
        ] {
            let b = MAP.replace(from, to);
            assert_ne!(b, MAP);
            assert!(detailed(MAP, &b).complete, "{from} -> {to}");
            assert!(detailed(&b, MAP).complete, "{to} -> {from}");
        }
    }

    #[test]
    fn detailed_says_when_a_map_change_is_not_shown() {
        for (from, to) in [
            // Each with an ordinary change beside it, which is shown.
            ("hp 5\n", "hp 7\n# strong\n\n"),
            ("x 1\ny 1\nhp 5\n", "hp 7\ny 1\nx 1\n"),
            ("hp 5\n", "hp 7\nhp 8\n"),
            ("width 3\nheight 3\n", "height 3\nwidth 3\n"),
            ("width 3\n", "width 3\nwidth 4\n"),
            ("arch wall", "\narch wall"),
            ("arch wall\nx 2\ny 0\nend\n", "arch wall\nx 2\ny 0\nend"),
            ("\n", "\r\n"),
            // Changed, and under the floor now.
            (
                "arch floor\nx 1\ny 1\nend\narch orc\nx 1\ny 1\nhp 5\nend\n",
                "arch orc\nx 1\ny 1\nhp 7\nend\narch floor\nx 1\ny 1\nend\n",
            ),
            // Only the order of the tiles.
            (
                "arch orc\nx 1\ny 1\nhp 5\nend\narch wall\nx 2\ny 0\nend\n",
                "arch wall\nx 2\ny 0\nend\narch orc\nx 1\ny 1\nhp 5\nend\n",
            ),
        ] {
            let b = MAP.replace(from, to);
            assert_ne!(b, MAP);
            assert!(!detailed(MAP, &b).complete, "{from} -> {to}");
            assert!(!detailed(&b, MAP).complete, "{to} -> {from}");
        }
    }

    #[test]
    fn detailed_says_when_an_arch_change_is_not_shown() {
        let a = "Object a\nhp 1\nend\nMore\nObject a2\nx 1\nend\nObject b\nend\n";
        for (from, to, complete) in [
            ("hp 1", "hp 2", true),
            ("Object b\nend\n", "", true),
            (
                "Object b\nend\n",
                "Object b\nend\nMore\nObject b2\nend\n",
                true,
            ),
            ("More\n", "", false),
            ("Object b", "# the last\nObject b", true),
            ("Object b\nend\n", "# gone\n", true),
            ("hp 1\n", "hp 1\n\n", false),
            ("Object b\nend\n", "Object b\nend\nObject a\nend\n", false),
            (
                "Object a\nhp 1\nend\n",
                "Object b\nend\nObject a\nhp 1\nend\n",
                false,
            ),
        ] {
            let b = a.replace(from, to);
            assert_eq!(detailed(a, &b).complete, complete, "{from} -> {to}");
            assert_eq!(detailed(&b, a).complete, complete, "{to} -> {from}");
        }
    }

    #[test]
    fn detailed_lists_comments() {
        let a = "# top\n# old\nObject a\n# weak\nhp 1\n# end\nend\n";
        let b = "# top\n# new\nObject a\n# strong\nhp 1\n# end\nend\n";
        let change = |change, text: &str| CommentChange {
            change,
            text: text.into(),
        };
        let d = detailed(a, b);
        assert!(d.complete);
        assert_eq!(
            d.comments,
            vec![
                change(Change::Removed, "# old"),
                change(Change::Added, "# new")
            ]
        );
        let StructureDiff::Arch { arches } = d.structure else {
            panic!()
        };
        assert_eq!(
            arches[0].comments,
            vec![
                change(Change::Removed, "# weak"),
                change(Change::Added, "# strong")
            ]
        );
        // The web app's diff has the text beside it, and leaves them out.
        assert_eq!(
            diff(Some(&doc(a)), Some(&doc(b))),
            Some(StructureDiff::Arch { arches: vec![] })
        );
        // In a map's header, and in an object that was added.
        let b = MAP.replace("name A\n", "# cave\nname A\n") + "arch gem\n# shiny\nend\n";
        let d = detailed(MAP, &b);
        assert!(d.complete);
        assert_eq!(d.header_comments, vec![change(Change::Added, "# cave")]);
        let StructureDiff::Map { tiles, .. } = d.structure else {
            panic!()
        };
        assert_eq!(
            tiles[0].objects[0].comments,
            vec![change(Change::Added, "# shiny")]
        );
        // One that is the same but elsewhere is not listed.
        let moved = a.replace("# weak\nhp 1\n", "hp 1\n# weak\n");
        assert!(!detailed(a, &moved).complete);
        // Nor is it when another one, with the same text, was added.
        let a = "# -\nObject a\nend\nObject b\nend\n";
        let b = "Object a\nend\n# -\nObject b\nend\n# -\n";
        assert!(!detailed(a, b).complete);
    }
}
