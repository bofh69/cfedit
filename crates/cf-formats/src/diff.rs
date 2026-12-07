//! Structural diffs: what changed between two versions of a map (header
//! attributes, and objects tile by tile) or of an arch file (arch by arch).
//! The text diff comes from git; this says what it means.

use crate::{Document, Field, FileKind, Object, content};
use serde::Serialize;
use std::collections::BTreeMap;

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

/// An object that was added, removed or changed.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ObjectChange {
    pub change: Change,
    pub arch: String,
    /// Its `name`, when it has one (in the newer version, if both do).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// For a changed object: the attributes that differ.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub attrs: Vec<AttrChange>,
    /// For a changed object: what changed in its inventory.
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

fn whole(change: Change, o: &Object) -> ObjectChange {
    ObjectChange {
        change,
        arch: o.name.clone(),
        name: o.attr("name").map(str::to_string),
        attrs: Vec::new(),
        inventory: Vec::new(),
        moved: false,
    }
}

fn changed(a: &Object, b: &Object, skip: &[&str]) -> ObjectChange {
    let ia: Vec<&Object> = a.inventory().collect();
    let ib: Vec<&Object> = b.inventory().collect();
    ObjectChange {
        change: Change::Changed,
        arch: b.name.clone(),
        name: b.attr("name").or(a.attr("name")).map(str::to_string),
        attrs: attr_changes(a, b, skip),
        inventory: sequence(&ia, &ib),
        moved: false,
    }
}

/// Above this many pairs of objects, two stacks are not compared closely.
const MAX_LCS: usize = 1_000_000;

/// The changes between two stacks of objects: the longest run of objects
/// kept as they were is unchanged; of the rest, an object removed and one
/// added with the same arch are one changed object.
fn sequence(a: &[&Object], b: &[&Object]) -> Vec<ObjectChange> {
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
                let mut c = changed(a[gone[k]], b[j], &["x", "y"]);
                c.moved = ta[gone[k]] == tb[j];
                out.push(c);
            }
            None => out.push(whole(Change::Added, b[j])),
        }
    }
    for (k, &i) in gone.iter().enumerate() {
        if !paired[k] {
            out.push(whole(Change::Removed, a[i]));
        }
    }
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

fn diff_maps(a: &Document, b: &Document) -> StructureDiff {
    let header = match (a.objects().next(), b.objects().next()) {
        (Some(ha), Some(hb)) => attr_changes(ha, hb, &[]),
        _ => Vec::new(),
    };
    let (ta, tb) = (tiles(a), tiles(b));
    let mut keys: Vec<&(i64, i64)> = ta.keys().chain(tb.keys()).collect();
    keys.sort();
    keys.dedup();
    let tiles = keys
        .into_iter()
        .filter_map(|k| {
            let none = Vec::new();
            let objects = sequence(ta.get(k).unwrap_or(&none), tb.get(k).unwrap_or(&none));
            (!objects.is_empty()).then_some(TileChange {
                x: k.1,
                y: k.0,
                objects,
            })
        })
        .collect();
    StructureDiff::Map { header, tiles }
}

fn diff_arches(a: &Document, b: &Document) -> StructureDiff {
    let mut old: BTreeMap<&str, &Object> = BTreeMap::new();
    for o in a.objects() {
        old.entry(o.name.as_str()).or_insert(o);
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut arches = Vec::new();
    for o in b.objects() {
        if !seen.insert(o.name.as_str()) {
            continue;
        }
        match old.get(o.name.as_str()) {
            None => arches.push(whole(Change::Added, o)),
            Some(p) if p.to_text() != o.to_text() => {
                let c = changed(p, o, &[]);
                // Only blank lines or comments changed: nothing to say.
                if !c.attrs.is_empty() || !c.inventory.is_empty() {
                    arches.push(c);
                }
            }
            Some(_) => {}
        }
    }
    for o in a.objects() {
        if !seen.contains(o.name.as_str()) {
            seen.insert(o.name.as_str());
            arches.push(whole(Change::Removed, o));
        }
    }
    StructureDiff::Arch { arches }
}

/// What changed from `a` to `b`, when both are maps or both arch files.
/// A missing side (the file was added or deleted) counts as empty.
pub fn diff(a: Option<&Document>, b: Option<&Document>) -> Option<StructureDiff> {
    let kind = b.or(a)?.kind;
    if a.is_some_and(|d| d.kind != kind) {
        return None;
    }
    let empty = Document {
        kind,
        items: Vec::new(),
        newline: "\n",
    };
    let (a, b) = (a.unwrap_or(&empty), b.unwrap_or(&empty));
    Some(match kind {
        FileKind::Map => diff_maps(a, b),
        FileKind::Arch => diff_arches(a, b),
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
}
