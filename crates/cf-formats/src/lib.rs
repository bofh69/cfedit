//! Lossless parser and serialiser for Crossfire map files (`arch map … end`
//! followed by objects) and arch files (`Object … end`, joined by `More`),
//! and parsers for the other content files: treasure lists ([`treasure`]),
//! quests ([`quests`]), CFAnim scenes ([`anim`]), image licences
//! ([`licence`]) and NPC dialogues ([`dialogue`], JSON, read only); checks
//! ([`check`]) and structural diffs ([`diff`]) of maps and arch files.
//!
//! Every byte of the input is kept: each line is stored with its original
//! line terminator, and lines the parser does not understand (comments,
//! blank lines, stray text) are kept as raw lines. Serialising an unchanged
//! [`Document`] therefore gives back the exact input, which is what lets
//! cfedit commit small, reviewable diffs.

pub mod anim;
pub mod check;
pub mod dialogue;
pub mod diff;
pub mod licence;
mod merge;
mod parse;
pub mod quests;
mod text;
pub mod treasure;
mod view;

pub use merge::{MergeOutcome, merge_maps, merge_maps_by_tile};
pub use parse::{ParseError, parse, parse_as};
pub use view::{MapView, ObjectView, map_view};

/// Which kind of Crossfire file a document is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FileKind {
    /// A map: starts with an `arch map` header object.
    Map,
    /// An arch definition file (`.arc`): `Object` blocks.
    Arch,
}

/// The keyword that opened an object.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Keyword {
    /// `arch NAME`, used in maps and for inventories.
    Arch,
    /// `Object NAME`, used in arch files.
    Object,
}

/// A parsed file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Document {
    pub kind: FileKind,
    pub items: Vec<Item>,
    /// Line terminator used when new lines are added (`"\n"` or `"\r\n"`).
    pub newline: &'static str,
}

/// A top-level element of a document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Item {
    Object(Object),
    /// The `More` line that joins the parts of a multi-part arch.
    More(String),
    /// A line kept verbatim (comment, blank line, unknown text).
    Raw(String),
}

/// One `arch`/`Object` block, with its body and closing `end`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Object {
    pub keyword: Keyword,
    pub name: String,
    /// The raw opening line, including its terminator.
    pub head: String,
    pub body: Vec<Field>,
    /// The raw `end` line, including its terminator (if any).
    pub end: String,
}

/// One element of an object's body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Field {
    /// `key value` or a bare `key`.
    Attr {
        key: String,
        value: Option<String>,
        raw: String,
    },
    /// A multi-line block such as `msg … endmsg`.
    Block {
        key: String,
        start: String,
        lines: Vec<String>,
        end: String,
    },
    /// An object inside this one (map inventories).
    Inventory(Object),
    /// A line kept verbatim (comment, blank line).
    Raw(String),
}

/// Multi-line block keywords and their terminators.
pub(crate) const BLOCKS: &[(&str, &str)] = &[
    ("msg", "endmsg"),
    ("lore", "endlore"),
    ("maplore", "endmaplore"),
];

/// Strips the line terminator from a raw line.
pub(crate) fn content(raw: &str) -> &str {
    raw.trim_end_matches(['\n', '\r'])
}

impl Document {
    /// Serialises the document. For an unchanged document this is
    /// byte-identical to the parsed input.
    pub fn to_text(&self) -> String {
        let mut out = String::new();
        for item in &self.items {
            match item {
                Item::Object(o) => o.write(&mut out),
                Item::More(raw) | Item::Raw(raw) => out.push_str(raw),
            }
        }
        out
    }

    /// Top-level objects, in file order.
    pub fn objects(&self) -> impl Iterator<Item = &Object> {
        self.items.iter().filter_map(|i| match i {
            Item::Object(o) => Some(o),
            _ => None,
        })
    }

    /// Mutable top-level objects, in file order.
    pub fn objects_mut(&mut self) -> impl Iterator<Item = &mut Object> {
        self.items.iter_mut().filter_map(|i| match i {
            Item::Object(o) => Some(o),
            _ => None,
        })
    }
}

impl Object {
    /// The object's text, exactly as parsed (plus any edits).
    pub fn to_text(&self) -> String {
        let mut out = String::new();
        self.write(&mut out);
        out
    }

    fn write(&self, out: &mut String) {
        out.push_str(&self.head);
        for f in &self.body {
            match f {
                Field::Attr { raw, .. } | Field::Raw(raw) => out.push_str(raw),
                Field::Block {
                    start, lines, end, ..
                } => {
                    out.push_str(start);
                    lines.iter().for_each(|l| out.push_str(l));
                    out.push_str(end);
                }
                Field::Inventory(o) => o.write(out),
            }
        }
        out.push_str(&self.end);
    }

    /// The value of the first attribute named `key`. A bare `key` line
    /// gives `Some("")`.
    pub fn attr(&self, key: &str) -> Option<&str> {
        self.body.iter().find_map(|f| match f {
            Field::Attr { key: k, value, .. } if k == key => Some(value.as_deref().unwrap_or("")),
            _ => None,
        })
    }

    /// An integer attribute, or `default` when missing or not a number.
    pub fn int_attr(&self, key: &str, default: i64) -> i64 {
        self.attr(key)
            .and_then(|v| v.trim().parse().ok())
            .unwrap_or(default)
    }

    /// The text of a multi-line block such as `msg`, without terminators.
    pub fn block(&self, key: &str) -> Option<String> {
        self.body.iter().find_map(|f| match f {
            Field::Block { key: k, lines, .. } if k == key => Some(
                lines
                    .iter()
                    .map(|l| content(l))
                    .collect::<Vec<_>>()
                    .join("\n"),
            ),
            _ => None,
        })
    }

    /// Objects in this object's inventory.
    pub fn inventory(&self) -> impl Iterator<Item = &Object> {
        self.body.iter().filter_map(|f| match f {
            Field::Inventory(o) => Some(o),
            _ => None,
        })
    }

    /// Sets attribute `key` to `value`, changing the first existing line in
    /// place or adding a new line before `end`. Other lines are untouched.
    pub fn set_attr(&mut self, key: &str, value: &str, newline: &str) {
        let raw = format!("{key} {value}{newline}");
        for f in &mut self.body {
            if let Field::Attr {
                key: k,
                value: v,
                raw: r,
            } = f
                && k == key
            {
                // Keep the line's own terminator.
                let term = &r[content(r).len()..];
                *r = format!("{key} {value}{term}");
                *v = Some(value.to_string());
                return;
            }
        }
        self.body.push(Field::Attr {
            key: key.to_string(),
            value: Some(value.to_string()),
            raw,
        });
    }

    /// Removes every attribute line named `key`. Returns whether any was removed.
    pub fn remove_attr(&mut self, key: &str) -> bool {
        let before = self.body.len();
        self.body
            .retain(|f| !matches!(f, Field::Attr { key: k, .. } if k == key));
        before != self.body.len()
    }
}
