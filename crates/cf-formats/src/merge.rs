//! Three-way merge of map files at the level of objects.
//!
//! A line-based merge treats edits on neighbouring lines as conflicts, and
//! objects added on both sides at the end of a file get interleaved. Here
//! maps are merged tile by tile:
//! - a tile that one side changed is taken from that side as it is, with
//!   the order of its stack;
//! - on a tile that both changed, objects are matched by arch name and
//!   their order among those with that name. Objects added on either side
//!   are kept, an object changed or removed on one side only takes that
//!   change, and one changed on both sides is merged attribute by
//!   attribute, if neither side changed its inventory or message;
//! - it is a conflict when both sides restacked a tile or replaced the same
//!   object, when it is not clear which object is which, and for anything
//!   else. The caller should then not use the result.

use crate::{Document, Field, FileKind, Item, Object, ParseError, parse};
use std::collections::{BTreeMap, HashMap};

/// The result of [`merge_maps`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergeOutcome {
    /// The merged file. Only meaningful when `conflicts` is empty.
    pub text: String,
    /// One description per object that could not be merged.
    pub conflicts: Vec<String>,
}

type Key = (String, i64, i64, usize);

/// What the two sides are called in the conflicts.
#[derive(Debug, Clone, Copy)]
pub struct Sides {
    /// As in "was removed in ours".
    pub ours: &'static str,
    pub theirs: &'static str,
    /// As in "was changed on both sides".
    pub both: &'static str,
}

impl Sides {
    /// As git calls them.
    pub const GIT: Sides = Sides {
        ours: "in ours",
        theirs: "in theirs",
        both: "on both sides",
    };
    /// For a user's copy of a file that is in git.
    pub const COPY: Sides = Sides {
        ours: "by you",
        theirs: "in git",
        both: "both in git and by you",
    };

    fn swapped(self) -> Sides {
        Sides {
            ours: self.theirs,
            theirs: self.ours,
            both: self.both,
        }
    }
}

/// Why an object could not be merged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Clash {
    RemovedByThem,
    RemovedByUs,
    ChangedByBoth,
}

fn key_objects<'a>(objects: impl IntoIterator<Item = &'a Object>) -> Vec<(Key, &'a Object)> {
    let mut seen: HashMap<(String, i64, i64), usize> = HashMap::new();
    objects
        .into_iter()
        .map(|o| {
            let pos = (o.name.clone(), o.int_attr("x", 0), o.int_attr("y", 0));
            let n = seen.entry(pos.clone()).or_default();
            let key = (pos.0, pos.1, pos.2, *n);
            *n += 1;
            (key, o)
        })
        .collect()
}

fn describe(k: &Key) -> String {
    format!("{} at {},{}", k.0, k.1, k.2)
}

/// Attribute name to value (`None` for a bare attribute); first occurrence.
fn attrs(o: &Object) -> BTreeMap<String, Option<String>> {
    let mut m = BTreeMap::new();
    for f in &o.body {
        if let Field::Attr { key, value, .. } = f {
            m.entry(key.clone()).or_insert_with(|| value.clone());
        }
    }
    m
}

/// Everything but plain attributes: blocks, inventory, comments.
fn non_attr_text(o: &Object) -> String {
    let mut s = String::new();
    for f in &o.body {
        match f {
            Field::Attr { .. } => {}
            Field::Raw(r) => s.push_str(r),
            Field::Block {
                start, lines, end, ..
            } => {
                s.push_str(start);
                lines.iter().for_each(|l| s.push_str(l));
                s.push_str(end);
            }
            Field::Inventory(inv) => s.push_str(&inv.to_text()),
        }
    }
    s
}

/// Merges an object changed on both sides, or `None` on a conflict.
fn merge_object(base: &Object, ours: &Object, theirs: &Object, newline: &str) -> Option<Object> {
    let b = non_attr_text(base);
    if non_attr_text(ours) != b || non_attr_text(theirs) != b {
        return None;
    }
    let (ba, oa, ta) = (attrs(base), attrs(ours), attrs(theirs));
    let mut out = ours.clone();
    let keys: std::collections::BTreeSet<&String> =
        ba.keys().chain(oa.keys()).chain(ta.keys()).collect();
    for key in keys {
        let (bv, ov, tv) = (ba.get(key), oa.get(key), ta.get(key));
        if tv == bv || ov == tv {
            continue; // Theirs did not change it, or both made the same change.
        }
        if ov != bv {
            return None; // Both changed it differently.
        }
        match tv {
            None => {
                out.remove_attr(key);
            }
            Some(Some(v)) => out.set_attr(key, v, newline),
            Some(None) => {
                // A bare attribute (no value).
                out.remove_attr(key);
                out.body.push(Field::Attr {
                    key: key.clone(),
                    value: None,
                    raw: format!("{key}{newline}"),
                });
            }
        }
    }
    Some(out)
}

/// Merges the changes from `base` to `theirs` into `ours`: the objects in
/// our order, then those they added, and what could not be merged.
fn merge_objects(
    base: &[(Key, &Object)],
    ours: &[(Key, &Object)],
    theirs: &[(Key, &Object)],
    newline: &str,
) -> (Vec<Object>, Vec<(Key, Clash)>) {
    let by_key = |list: &[(Key, &Object)]| -> HashMap<Key, Object> {
        list.iter()
            .map(|(k, o)| (k.clone(), (*o).clone()))
            .collect()
    };
    let (base_objs, theirs_by_key) = (by_key(base), by_key(theirs));
    let ours_keys: std::collections::HashSet<&Key> = ours.iter().map(|(k, _)| k).collect();

    let mut conflicts = Vec::new();
    let mut merged: Vec<Object> = Vec::new();
    for (key, o) in ours {
        let (b, t) = (base_objs.get(key), theirs_by_key.get(key));
        match (b, t) {
            // Added by us, or not touched by them: keep ours.
            (None, None) => merged.push((*o).clone()),
            (None, Some(t)) => {
                // Both added an object here: keep both unless identical.
                merged.push((*o).clone());
                if t.to_text() != o.to_text() {
                    merged.push(t.clone());
                }
            }
            (Some(b), None) => {
                // Removed by them: fine if we did not change it.
                if b.to_text() != o.to_text() {
                    conflicts.push((key.clone(), Clash::RemovedByThem));
                    merged.push((*o).clone());
                }
            }
            (Some(b), Some(t)) => {
                let (bt, ot, tt) = (b.to_text(), o.to_text(), t.to_text());
                if tt == bt || ot == tt {
                    merged.push((*o).clone());
                } else if ot == bt {
                    merged.push(t.clone());
                } else if let Some(m) = merge_object(b, o, t, newline) {
                    merged.push(m);
                } else {
                    conflicts.push((key.clone(), Clash::ChangedByBoth));
                    merged.push((*o).clone());
                }
            }
        }
    }
    // Objects only in theirs: added there (keep), or removed by us.
    for (key, t) in theirs {
        if ours_keys.contains(key) {
            continue;
        }
        match base_objs.get(key) {
            None => merged.push((*t).clone()),
            Some(b) if b.to_text() != t.to_text() => {
                conflicts.push((key.clone(), Clash::RemovedByUs));
            }
            Some(_) => {}
        }
    }
    (merged, conflicts)
}

fn parse_map(text: &str) -> Result<Document, ParseError> {
    match parse(text)? {
        Some(doc) if doc.kind == FileKind::Map => Ok(doc),
        _ => Err(ParseError {
            line: 1,
            message: "not a map".into(),
        }),
    }
}

type Tile = (i64, i64);

/// A map's objects by tile, without its header, each stack bottom first,
/// and the tiles in the order the file has them.
fn stacks(doc: &Document) -> (HashMap<Tile, Vec<&Object>>, Vec<Tile>) {
    let (mut by_tile, mut order) = (HashMap::<Tile, Vec<&Object>>::new(), Vec::new());
    for o in doc.objects().skip(1) {
        let at = (o.int_attr("x", 0), o.int_attr("y", 0));
        by_tile
            .entry(at)
            .or_insert_with(|| {
                order.push(at);
                Vec::new()
            })
            .push(o);
    }
    (by_tile, order)
}

fn texts(objects: &[&Object]) -> Vec<String> {
    objects.iter().map(|o| o.to_text()).collect()
}

/// Whether an attribute is given twice: only the first would be merged.
fn repeats_attr(o: &Object) -> bool {
    let mut seen = std::collections::HashSet::new();
    o.body
        .iter()
        .any(|f| matches!(f, Field::Attr { key, .. } if !seen.insert(key)))
}

/// Merges one stack that both sides changed, or says why it cannot be.
fn merge_stack(
    base: &[&Object],
    ours: &[&Object],
    theirs: &[&Object],
    newline: &str,
    sides: Sides,
) -> Result<Vec<Object>, Vec<String>> {
    let both = sides.both;
    let all = || base.iter().chain(ours).chain(theirs);
    let place = |what: &str| {
        let o = all().next().expect("a stack that changed has objects");
        let (x, y) = (o.int_attr("x", 0), o.int_attr("y", 0));
        Err(vec![format!("the tile {x},{y} {what}")])
    };
    if all().any(|o| repeats_attr(o)) {
        return place(&format!(
            "was changed {both}, and has an attribute given twice"
        ));
    }
    // Objects of one arch are told apart by their order only: when there
    // are several, just one side may have changed them.
    for name in all().map(|o| &o.name) {
        let of = |list: &[&Object]| -> Vec<String> {
            let same = list.iter().filter(|o| o.name == *name);
            same.map(|o| o.to_text()).collect()
        };
        let (b, o, t) = (of(base), of(ours), of(theirs));
        if b.len().max(o.len()).max(t.len()) > 1 && b != o && b != t && o != t {
            return Err(vec![format!(
                "{} were changed {both}, and there are several",
                describe(&key_objects(all().filter(|o| o.name == *name).copied())[0].0)
            )]);
        }
    }
    let [b, o, t] = [base, ours, theirs].map(|list| key_objects(list.iter().copied()));
    let keys = |list: &[(Key, &Object)]| -> Vec<Key> { list.iter().map(|k| k.0.clone()).collect() };
    let (kb, ko, kt) = (keys(&b), keys(&o), keys(&t));
    let added = |k: &[Key]| -> Vec<Key> { k.iter().filter(|k| !kb.contains(k)).cloned().collect() };
    let (new_o, new_t) = (added(&ko), added(&kt));
    let replaced = kb.iter().any(|k| !ko.contains(k) && !kt.contains(k));
    if replaced && !new_o.is_empty() && !new_t.is_empty() && texts(ours) != texts(theirs) {
        return place(&format!("had an object replaced {both}"));
    }
    // Whether a side only took objects away and put others on top.
    let only_on_top = |k: &[Key]| {
        let mut expected: Vec<Key> = kb.iter().filter(|b| k.contains(b)).cloned().collect();
        expected.extend(added(k));
        expected == k
    };
    let (merged, clashes, swapped) = if only_on_top(&kt) {
        let (m, c) = merge_objects(&b, &o, &t, newline);
        (m, c, false)
    } else if only_on_top(&ko) {
        // They restacked it or put something underneath: keep their order.
        let (m, c) = merge_objects(&b, &t, &o, newline);
        (m, c, true)
    } else {
        return place(&format!("was restacked {both}"));
    };
    if clashes.is_empty() {
        return Ok(merged);
    }
    Err(clashes
        .iter()
        .map(|(key, clash)| {
            let Sides { ours, theirs, .. } = if swapped { sides.swapped() } else { sides };
            let what = match clash {
                Clash::ChangedByBoth => format!("changed {both}"),
                Clash::RemovedByThem => format!("removed {theirs} but changed {ours}"),
                Clash::RemovedByUs => format!("removed {ours} but changed {theirs}"),
            };
            format!("{} was {what}", describe(key))
        })
        .collect())
}

/// Merges the changes from `base` to `theirs` into `ours`, tile by tile.
/// All three must be maps. Nothing that either side changed is left out of
/// the result: what cannot be merged is a conflict.
pub fn merge_maps(
    base: &str,
    ours: &str,
    theirs: &str,
    sides: Sides,
) -> Result<MergeOutcome, ParseError> {
    let docs = [parse_map(base)?, parse_map(ours)?, parse_map(theirs)?];
    let [bdoc, odoc, tdoc] = &docs;
    let newline = odoc.newline;
    let refuse = |why: &str| {
        Ok(MergeOutcome {
            text: ours.to_string(),
            conflicts: vec![why.to_string()],
        })
    };
    let mixed =
        |t: &str| t.contains("\r\n") && t.matches("\r\n").count() != t.matches('\n').count();
    if docs.iter().any(|d| d.newline != newline) || [base, ours, theirs].into_iter().any(mixed) {
        return refuse("the line endings differ");
    }
    let mut conflicts = Vec::new();

    // Comments and blank lines between objects stay where one side has them.
    let stray = |doc: &Document| -> Vec<String> {
        let lines = doc.items.iter().filter_map(|i| match i {
            Item::Raw(r) | Item::More(r) => Some(crate::content(r).to_string()),
            Item::Object(_) => None,
        });
        lines.collect()
    };
    let (sb, so, st) = (stray(bdoc), stray(odoc), stray(tdoc));
    if st != sb && st != so {
        if so == sb {
            // Only they changed them: put our changes into their file.
            return merge_maps(base, theirs, ours, sides.swapped());
        }
        conflicts.push(format!(
            "comments or blank lines between objects were changed {}",
            sides.both
        ));
    }

    let headers = docs.each_ref().map(|d| d.objects().next());
    let [Some(hb), Some(ho), Some(ht)] = headers else {
        return refuse("a side has no map header");
    };
    if [hb, ho, ht].iter().any(|h| h.name != "map") {
        return refuse("a side has no map header");
    }
    let (tb, to, tt) = (hb.to_text(), ho.to_text(), ht.to_text());
    let header = if tt == tb || tt == to {
        Some(ho.clone())
    } else if to == tb {
        Some(ht.clone())
    } else if [hb, ho, ht].into_iter().any(repeats_attr) {
        None
    } else {
        merge_object(hb, ho, ht, newline)
    };
    if header.is_none() {
        conflicts.push(format!("the map header was changed {}", sides.both));
    }

    let ((b, _), (o, our_order), (t, their_order)) = (stacks(bdoc), stacks(odoc), stacks(tdoc));
    // The tiles whose stack is not ours.
    let mut changed: HashMap<Tile, Vec<Object>> = HashMap::new();
    // Tiles only they have, by the tile of ours they come after.
    let mut after: HashMap<Option<Tile>, Vec<Tile>> = HashMap::new();
    let mut last = None;
    let only_ours = our_order.iter().filter(|k| !t.contains_key(k));
    for at in their_order.iter().chain(only_ours) {
        let none: &[&Object] = &[];
        let sb = b.get(at).map_or(none, |l| l);
        let so = o.get(at).map_or(none, |l| l);
        let st = t.get(at).map_or(none, |l| l);
        if o.contains_key(at) {
            last = Some(*at);
        } else {
            after.entry(last).or_default().push(*at);
        }
        if st == sb || st == so {
            continue;
        }
        let merged = if so == sb {
            st.iter().map(|o| (*o).clone()).collect()
        } else {
            match merge_stack(sb, so, st, newline, sides) {
                Ok(m) => m,
                Err(why) => {
                    conflicts.extend(why);
                    continue;
                }
            }
        };
        changed.insert(*at, merged);
    }
    if !conflicts.is_empty() {
        return Ok(MergeOutcome {
            text: ours.to_string(),
            conflicts,
        });
    }

    // Our file, with each changed stack where the tile's objects were.
    let mut left: HashMap<Tile, usize> = o.iter().map(|(k, l)| (*k, l.len())).collect();
    let mut text = String::new();
    let mut put = |part: &str| {
        // The last line of a file may lack a newline.
        if !text.is_empty() && !text.ends_with('\n') {
            text.push_str(newline);
        }
        text.push_str(part);
    };
    let mut header = header;
    for item in &odoc.items {
        let object = match item {
            Item::Raw(r) | Item::More(r) => {
                put(r);
                continue;
            }
            Item::Object(o) => o,
        };
        let done = if let Some(h) = header.take() {
            put(&h.to_text());
            None
        } else {
            let at = (object.int_attr("x", 0), object.int_attr("y", 0));
            let n = left.get_mut(&at).expect("a tile of ours");
            match changed.get(&at) {
                None => put(&object.to_text()),
                // As many as before: each in its old place in the file.
                Some(stack) if stack.len() == o[&at].len() => {
                    put(&stack[stack.len() - *n].to_text())
                }
                Some(stack) if *n == o[&at].len() => stack.iter().for_each(|o| put(&o.to_text())),
                Some(_) => {}
            }
            *n -= 1;
            if *n > 0 {
                continue;
            }
            Some(at)
        };
        for at in after.remove(&done).unwrap_or_default() {
            let stack = changed.get(&at).into_iter().flatten();
            stack.for_each(|o| put(&o.to_text()));
        }
    }
    Ok(MergeOutcome {
        text,
        conflicts: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = "arch map\nname Test\nwidth 3\nheight 2\nend\narch grass\nend\narch grass\nx 1\nend\narch chest\nx 1\ny 1\nend\n";

    fn merge(ours: &str, theirs: &str) -> MergeOutcome {
        merge_maps(BASE, ours, theirs, Sides::COPY).unwrap()
    }

    #[test]
    fn unchanged_sides() {
        assert_eq!(merge(BASE, BASE).text, BASE);
        let ours = BASE.replace("name Test", "name Mine");
        assert_eq!(merge(&ours, BASE).text, ours);
        assert_eq!(merge(BASE, &ours).text, ours);
    }

    #[test]
    fn additions_on_both_sides_are_kept() {
        let ours = format!("{BASE}arch wall\nx 2\nend\n");
        let theirs = format!("{BASE}arch door\nx 2\nend\n");
        let m = merge(&ours, &theirs);
        assert!(m.conflicts.is_empty());
        assert_eq!(
            m.text,
            format!("{BASE}arch wall\nx 2\nend\narch door\nx 2\nend\n")
        );
    }

    #[test]
    fn neighbouring_edits_merge() {
        // Header name changed by us, width by them: adjacent lines.
        let ours = BASE.replace("name Test", "name Mine");
        let theirs = BASE.replace("width 3", "width 4");
        let m = merge(&ours, &theirs);
        assert!(m.conflicts.is_empty(), "{:?}", m.conflicts);
        assert_eq!(
            m.text,
            BASE.replace("name Test", "name Mine")
                .replace("width 3", "width 4")
        );
    }

    #[test]
    fn removals_and_one_sided_changes() {
        let ours = BASE.replace("arch grass\nx 1\nend\n", "");
        let theirs = BASE.replace(
            "arch chest\nx 1\ny 1\nend\n",
            "arch chest\nx 1\ny 1\nname box\nend\n",
        );
        let m = merge(&ours, &theirs);
        assert!(m.conflicts.is_empty());
        assert_eq!(
            m.text,
            BASE.replace("arch grass\nx 1\nend\n", "")
                .replace("y 1\nend\n", "y 1\nname box\nend\n")
        );
    }

    #[test]
    fn real_clashes_are_conflicts() {
        let ours = BASE.replace("width 3", "width 5");
        let theirs = BASE.replace("width 3", "width 4");
        assert_eq!(
            merge(&ours, &theirs).conflicts,
            vec!["the map header was changed both in git and by you"]
        );
        // Removed by us, changed by them.
        let ours = BASE.replace("arch chest\nx 1\ny 1\nend\n", "");
        let theirs = BASE.replace("y 1\nend\n", "y 1\nname box\nend\n");
        assert_eq!(
            merge(&ours, &theirs).conflicts,
            vec!["chest at 1,1 was removed by you but changed in git"]
        );
        assert_eq!(
            merge(&theirs, &ours).conflicts,
            vec!["chest at 1,1 was removed in git but changed by you"]
        );
    }

    #[test]
    fn same_change_on_both_sides() {
        let both = BASE.replace("width 3", "width 4");
        let m = merge(&both, &both);
        assert!(m.conflicts.is_empty());
        assert_eq!(m.text, both);
    }

    fn by_tile(ours: &str, theirs: &str) -> MergeOutcome {
        merge_maps(STACK, ours, theirs, Sides::GIT).unwrap()
    }

    const STACK: &str = "arch map\nname Test\nwidth 3\nend\n\
        arch grass\nend\narch orc\nhp 5\nend\n\
        arch grass\nx 1\nend\narch chest\nx 1\nend\n\
        arch grass\nx 2\nend\n";

    #[test]
    fn by_tile_takes_a_stack_as_one_side_left_it() {
        let ours = STACK.replace("name Test", "name Mine");
        // A new floor under the orc, and the chest under the grass.
        let theirs = STACK
            .replace("width 3", "width 4")
            .replace("arch grass\nend\n", "arch sand\nend\n")
            .replace(
                "arch grass\nx 1\nend\narch chest\nx 1\nend\n",
                "arch chest\nx 1\nend\narch grass\nx 1\nend\n",
            );
        let m = by_tile(&ours, &theirs);
        assert_eq!(m.conflicts, Vec::<String>::new());
        assert_eq!(m.text, theirs.replace("name Test", "name Mine"));
        // The other way round it is the same map.
        assert_eq!(by_tile(&theirs, &ours).text, m.text);
    }

    #[test]
    fn by_tile_puts_new_and_emptied_tiles_in_place() {
        let ours = STACK.replace("hp 5", "hp 6");
        let theirs = STACK
            .replace("arch grass\nx 1\nend\narch chest\nx 1\nend\n", "")
            .replace(
                "arch grass\nx 2\n",
                "arch new\nx 1\ny 1\nend\narch grass\nx 2\n",
            );
        assert_eq!(by_tile(&ours, &theirs).text, theirs.replace("hp 5", "hp 6"));
        assert_eq!(by_tile(&theirs, &ours).text, theirs.replace("hp 5", "hp 6"));
    }

    #[test]
    fn by_tile_merges_a_stack_both_changed() {
        // An attribute here, a new floor there.
        let ours = STACK.replace("hp 5", "hp 6");
        let theirs = STACK.replace("arch grass\nend\n", "arch sand\nend\n");
        for m in [by_tile(&ours, &theirs), by_tile(&theirs, &ours)] {
            assert_eq!(m.conflicts, Vec::<String>::new());
            assert_eq!(m.text, theirs.replace("hp 5", "hp 6"));
        }
        // Something on top from each: ours first.
        let put = |a: &str| STACK.replace("hp 5\nend\n", &format!("hp 5\nend\narch {a}\nend\n"));
        assert_eq!(
            by_tile(&put("gem"), &put("key")).text,
            put("gem\nend\narch key")
        );
    }

    #[test]
    fn by_tile_conflicts() {
        let with = |from: &str, to: &str| {
            let s = STACK.replace(from, to);
            assert_ne!(s, STACK);
            s
        };
        let floor = "arch grass\nend\n";
        let orc = "arch orc\nhp 5\nend\n";
        for (ours, theirs, why) in [
            (
                with("hp 5", "hp 6"),
                with("hp 5", "hp 7"),
                "orc at 0,0 was changed on both sides",
            ),
            (
                with(orc, ""),
                with("hp 5", "hp 7"),
                "orc at 0,0 was removed in ours but changed in theirs",
            ),
            (
                with("hp 5", "hp 7"),
                with(orc, ""),
                "orc at 0,0 was removed in theirs but changed in ours",
            ),
            (
                with("width 3", "width 4"),
                with("width 3", "width 5"),
                "the map header was changed on both sides",
            ),
            (
                with(floor, "arch sand\nend\n"),
                with(floor, "arch snow\nend\n"),
                "the tile 0,0 had an object replaced on both sides",
            ),
            (
                with(floor, "arch sand\nend\narch grass\nend\n"),
                with(floor, "arch snow\nend\narch grass\nend\n"),
                "the tile 0,0 was restacked on both sides",
            ),
            (
                with("hp 5\nend\n", "hp 5\nend\narch orc\nhp 1\nend\n"),
                with("hp 5", "hp 7"),
                "orc at 0,0 were changed on both sides, and there are several",
            ),
            (
                with("hp 5", "hp 5\nhp 6"),
                with("hp 5", "hp 5\nsp 1"),
                "the tile 0,0 was changed on both sides, and has an attribute given twice",
            ),
            (
                with("arch orc", "# kind\narch orc"),
                with("arch orc", "# mean\narch orc"),
                "comments or blank lines between objects were changed on both sides",
            ),
            (
                with("hp 5", "hp 6"),
                STACK.replace('\n', "\r\n"),
                "the line endings differ",
            ),
        ] {
            assert_eq!(by_tile(&ours, &theirs).conflicts, vec![why]);
        }
    }

    #[test]
    fn by_tile_keeps_our_layout() {
        // Tiles mixed in the file, a comment, and no newline at the end.
        let base = "arch map\nend\narch a\nend\narch b\nx 1\nend\n# c\narch d\nend";
        let ours = base.replace("arch b\n", "arch b\nhp 1\n");
        let theirs = base.replace("arch map\n", "arch map\nname N\n") + "\narch e\nx 2\nend\n";
        let m = merge_maps(base, &ours, &theirs, Sides::GIT).unwrap();
        assert_eq!(m.conflicts, Vec::<String>::new());
        assert_eq!(
            m.text,
            "arch map\nname N\nend\narch a\nend\narch b\nhp 1\nx 1\nend\n\
             arch e\nx 2\nend\n# c\narch d\nend\n"
        );
    }

    #[test]
    fn by_tile_keeps_comments_either_side_changed() {
        let edit = STACK.replace("hp 5", "hp 6");
        let comment = STACK.replace("arch orc", "# mean\narch orc");
        let both = comment.replace("hp 5", "hp 6");
        assert_eq!(by_tile(&edit, &comment).text, both);
        assert_eq!(by_tile(&comment, &edit).text, both);
        // A conflict still has the sides the right way round.
        let removed = STACK.replace("arch orc\nhp 5\nend\n", "");
        let theirs = both.as_str();
        assert_eq!(
            by_tile(&removed, theirs).conflicts,
            vec!["orc at 0,0 was removed in ours but changed in theirs"]
        );
    }
}
