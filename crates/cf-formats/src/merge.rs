//! Three-way merge of map files at the level of objects.
//!
//! A line-based merge treats edits on neighbouring lines as conflicts, and
//! objects added on both sides at the end of a file get interleaved. Here
//! objects are matched by arch name, position and their order among objects
//! with that name and position:
//! - objects added on either side are kept (ours in place, theirs at the end);
//! - an object changed or removed on one side only takes that change;
//! - an object changed on both sides is merged attribute by attribute,
//!   if neither side changed its inventory or message;
//! - anything else is a conflict, and the caller should not use the result.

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

fn key_objects(doc: &Document) -> Vec<(Key, &Object)> {
    let mut seen: HashMap<(String, i64, i64), usize> = HashMap::new();
    doc.objects()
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

/// Merges the changes from `base` to `theirs` into `ours`. All three must
/// be maps.
pub fn merge_maps(base: &str, ours: &str, theirs: &str) -> Result<MergeOutcome, ParseError> {
    let parse_map = |text: &str| -> Result<Document, ParseError> {
        match parse(text)? {
            Some(doc) if doc.kind == FileKind::Map => Ok(doc),
            _ => Err(ParseError {
                line: 1,
                message: "not a map".into(),
            }),
        }
    };
    let (bdoc, odoc, tdoc) = (parse_map(base)?, parse_map(ours)?, parse_map(theirs)?);
    let newline = odoc.newline;
    let base_objs: HashMap<Key, &Object> = key_objects(&bdoc).into_iter().collect();
    let their_list = key_objects(&tdoc);
    let theirs_by_key: HashMap<&Key, &Object> = their_list.iter().map(|(k, o)| (k, *o)).collect();
    let our_list = key_objects(&odoc);
    let ours_keys: std::collections::HashSet<&Key> = our_list.iter().map(|(k, _)| k).collect();

    let mut conflicts = Vec::new();
    let mut merged: Vec<Object> = Vec::new();
    for (key, o) in &our_list {
        let (b, t) = (base_objs.get(key), theirs_by_key.get(key));
        match (b, t) {
            // Added by us, or not touched by them: keep ours.
            (None, None) => merged.push((*o).clone()),
            (None, Some(t)) => {
                // Both added an object here: keep both unless identical.
                merged.push((*o).clone());
                if t.to_text() != o.to_text() {
                    merged.push((*t).clone());
                }
            }
            (Some(b), None) => {
                // Removed by them: fine if we did not change it.
                if b.to_text() != o.to_text() {
                    conflicts.push(format!(
                        "{} was removed in git but changed by you",
                        describe(key)
                    ));
                    merged.push((*o).clone());
                }
            }
            (Some(b), Some(t)) => {
                let (bt, ot, tt) = (b.to_text(), o.to_text(), t.to_text());
                if tt == bt || ot == tt {
                    merged.push((*o).clone());
                } else if ot == bt {
                    merged.push((*t).clone());
                } else if let Some(m) = merge_object(b, o, t, newline) {
                    merged.push(m);
                } else {
                    conflicts.push(format!(
                        "{} was changed both in git and by you",
                        describe(key)
                    ));
                    merged.push((*o).clone());
                }
            }
        }
    }
    // Objects only in theirs: added there (keep), or removed by us.
    for (key, t) in &their_list {
        if ours_keys.contains(key) {
            continue;
        }
        match base_objs.get(key) {
            None => merged.push((*t).clone()),
            Some(b) if b.to_text() != t.to_text() => {
                conflicts.push(format!(
                    "{} was removed by you but changed in git",
                    describe(key)
                ));
            }
            Some(_) => {}
        }
    }

    // Rebuild the file from our layout: stray lines (comments, blank lines)
    // stay in place and each object slot takes the next merged object.
    // Extra objects (added on both sides) go at the end.
    let mut text = String::new();
    let mut objects = merged.into_iter();
    for item in &odoc.items {
        match item {
            Item::Raw(r) | Item::More(r) => text.push_str(r),
            Item::Object(_) => {
                if let Some(o) = objects.next() {
                    text.push_str(&o.to_text());
                }
            }
        }
    }
    for o in objects {
        // The file's last line may lack a newline.
        if !text.is_empty() && !text.ends_with('\n') {
            text.push_str(newline);
        }
        text.push_str(&o.to_text());
    }
    Ok(MergeOutcome { text, conflicts })
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = "arch map\nname Test\nwidth 3\nheight 2\nend\narch grass\nend\narch grass\nx 1\nend\narch chest\nx 1\ny 1\nend\n";

    fn merge(ours: &str, theirs: &str) -> MergeOutcome {
        merge_maps(BASE, ours, theirs).unwrap()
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
        assert_eq!(merge(&ours, &theirs).conflicts.len(), 1);
        // Removed by us, changed by them.
        let ours = BASE.replace("arch chest\nx 1\ny 1\nend\n", "");
        let theirs = BASE.replace("y 1\nend\n", "y 1\nname box\nend\n");
        assert_eq!(merge(&ours, &theirs).conflicts.len(), 1);
    }

    #[test]
    fn same_change_on_both_sides() {
        let both = BASE.replace("width 3", "width 4");
        let m = merge(&both, &both);
        assert!(m.conflicts.is_empty());
        assert_eq!(m.text, both);
    }
}
