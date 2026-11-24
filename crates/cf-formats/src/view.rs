//! A read-only, JSON-friendly view of a map, used by the web client.

use crate::{Document, Field, FileKind, Object};
use serde::Serialize;

/// One object on a map, with its inventory.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ObjectView {
    pub arch: String,
    pub x: i64,
    pub y: i64,
    /// Attributes other than `x` and `y`, in file order.
    pub attrs: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub msg: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub inventory: Vec<ObjectView>,
}

/// A map's header and objects.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct MapView {
    pub name: Option<String>,
    pub width: i64,
    pub height: i64,
    /// Header attributes, in file order.
    pub header: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub msg: Option<String>,
    /// Objects in file order; on each tile the last one is drawn on top.
    pub objects: Vec<ObjectView>,
}

fn attrs(o: &Object, skip: &[&str]) -> Vec<(String, String)> {
    o.body
        .iter()
        .filter_map(|f| match f {
            Field::Attr { key, value, .. } if !skip.contains(&key.as_str()) => {
                Some((key.clone(), value.clone().unwrap_or_default()))
            }
            _ => None,
        })
        .collect()
}

fn object_view(o: &Object) -> ObjectView {
    ObjectView {
        arch: o.name.clone(),
        x: o.int_attr("x", 0),
        y: o.int_attr("y", 0),
        attrs: attrs(o, &["x", "y"]),
        msg: o.block("msg"),
        inventory: o.inventory().map(object_view).collect(),
    }
}

/// Builds the view of a map document. Returns `None` for arch files or a
/// map without its `arch map` header.
pub fn map_view(doc: &Document) -> Option<MapView> {
    if doc.kind != FileKind::Map {
        return None;
    }
    let mut objects = doc.objects();
    let header = objects.next().filter(|o| o.name == "map")?;
    Some(MapView {
        name: header.attr("name").map(str::to_string),
        width: header.int_attr("width", 16),
        height: header.int_attr("height", 16),
        header: attrs(header, &[]),
        msg: header.block("msg"),
        objects: objects.map(object_view).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn view_of_a_small_map() {
        let doc =
            crate::parse("arch map\nname T\nwidth 3\nheight 2\nend\narch wall\nx 2\ny 1\nend\n")
                .unwrap()
                .unwrap();
        let v = map_view(&doc).unwrap();
        assert_eq!((v.width, v.height), (3, 2));
        assert_eq!(v.name.as_deref(), Some("T"));
        assert_eq!(v.objects[0].arch, "wall");
        assert_eq!((v.objects[0].x, v.objects[0].y), (2, 1));
        let json = serde_json::to_string(&v).unwrap();
        assert!(json.contains("\"arch\":\"wall\""));
    }
}
