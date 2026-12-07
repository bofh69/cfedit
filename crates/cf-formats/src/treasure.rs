//! Treasure list files (`.trs`), as the server reads them: a list starts
//! with `treasure NAME` (every entry is rolled on its own) or
//! `treasureone NAME` (one entry is picked, weighted by `chance`). Each
//! entry names an arch (`arch NAME`) or another list (`list NAME`) with
//! attributes such as `chance`, `magic` and `nrof`, and may have a `yes`
//! chain (used when the entry was made) and a `no` chain (when it was not),
//! each ending in `end`. Entries are joined by `more`; the chain ends in
//! `end`.
//!
//! ```text
//! treasure orc
//!     arch bow
//!         chance 30
//!     yes
//!         arch arrow
//!     end
//! more
//!     list orc_coins
//! end
//! ```
//!
//! Every line is kept with its terminator, comments with the entry they
//! are in, so serialising gives back the exact input.

use crate::ParseError;
use crate::text::{keyed, split_lines};

/// A line of an entry, or one of its branches.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TreasurePart {
    /// An attribute, the `arch`/`list` line, a comment or a blank line.
    Line(String),
    /// A `yes` (made) or `no` (not made) chain.
    Branch {
        yes: bool,
        line: String,
        chain: Chain,
    },
}

/// One entry of a chain.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Entry {
    pub parts: Vec<TreasurePart>,
}

/// Entries joined by `more` lines, closed by `end`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Chain {
    pub entries: Vec<Entry>,
    /// `mores[i]` is the line between entries `i` and `i + 1`.
    pub mores: Vec<String>,
    pub end: String,
}

/// A `treasure` or `treasureone` list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TreasureList {
    /// `treasureone`: one entry is picked.
    pub one: bool,
    pub name: String,
    pub header: String,
    pub chain: Chain,
}

/// A top-level element of a treasure file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TreasureItem {
    List(TreasureList),
    /// A line outside any list (comments, blank lines).
    Raw(String),
}

/// A parsed `.trs` file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TreasureFile {
    pub items: Vec<TreasureItem>,
}

/// What an entry makes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryRef<'a> {
    Arch(&'a str),
    List(&'a str),
}

impl Entry {
    /// The entry's attributes, `arch` and `list` included, in order.
    pub fn attrs(&self) -> impl Iterator<Item = (&str, &str)> {
        self.parts.iter().filter_map(|p| match p {
            TreasurePart::Line(l) => keyed(l),
            TreasurePart::Branch { .. } => None,
        })
    }

    /// The first value of `key`.
    pub fn attr(&self, key: &str) -> Option<&str> {
        self.attrs().find(|(k, _)| *k == key).map(|(_, v)| v)
    }

    /// The arch or list the entry makes (`list NONE` makes nothing).
    pub fn reference(&self) -> Option<EntryRef<'_>> {
        self.attrs().find_map(|(k, v)| match k {
            "arch" => Some(EntryRef::Arch(v)),
            "list" => Some(EntryRef::List(v)),
            _ => None,
        })
    }

    /// The `yes` or `no` chain.
    pub fn branch(&self, yes: bool) -> Option<&Chain> {
        self.parts.iter().find_map(|p| match p {
            TreasurePart::Branch { yes: y, chain, .. } if *y == yes => Some(chain),
            _ => None,
        })
    }

    fn write(&self, out: &mut String) {
        for p in &self.parts {
            match p {
                TreasurePart::Line(l) => out.push_str(l),
                TreasurePart::Branch { line, chain, .. } => {
                    out.push_str(line);
                    chain.write(out);
                }
            }
        }
    }
}

impl Chain {
    /// Every entry in this chain and its branches, depth first.
    pub fn all_entries(&self) -> Vec<&Entry> {
        let mut out = Vec::new();
        for e in &self.entries {
            out.push(e);
            for p in &e.parts {
                if let TreasurePart::Branch { chain, .. } = p {
                    out.extend(chain.all_entries());
                }
            }
        }
        out
    }

    fn write(&self, out: &mut String) {
        for (i, e) in self.entries.iter().enumerate() {
            if i > 0
                && let Some(m) = self.mores.get(i - 1)
            {
                out.push_str(m);
            }
            e.write(out);
        }
        out.push_str(&self.end);
    }
}

impl TreasureFile {
    /// Parses a treasure file. A list or branch without `end` is an error.
    pub fn parse(text: &str) -> Result<Self, ParseError> {
        let lines = split_lines(text);
        let mut i = 0;
        let mut items = Vec::new();
        while i < lines.len() {
            let raw = lines[i];
            i += 1;
            match keyed(raw) {
                Some((k @ ("treasure" | "treasureone"), name)) if !name.is_empty() => {
                    let what = format!("`{k} {name}`");
                    let opened = i;
                    let chain = chain(&lines, &mut i, opened, &what)?;
                    items.push(TreasureItem::List(TreasureList {
                        one: k == "treasureone",
                        name: name.to_string(),
                        header: raw.to_string(),
                        chain,
                    }));
                }
                _ => items.push(TreasureItem::Raw(raw.to_string())),
            }
        }
        Ok(TreasureFile { items })
    }

    /// The file's text; for an unchanged file, the exact input.
    pub fn to_text(&self) -> String {
        let mut out = String::new();
        for item in &self.items {
            match item {
                TreasureItem::Raw(l) => out.push_str(l),
                TreasureItem::List(l) => {
                    out.push_str(&l.header);
                    l.chain.write(&mut out);
                }
            }
        }
        out
    }

    /// The lists, in file order.
    pub fn lists(&self) -> impl Iterator<Item = &TreasureList> {
        self.items.iter().filter_map(|i| match i {
            TreasureItem::List(l) => Some(l),
            TreasureItem::Raw(_) => None,
        })
    }
}

impl TreasureList {
    /// The lists this one uses, in any branch, each once, `NONE` left out.
    pub fn lists_used(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        for e in self.chain.all_entries() {
            if let Some(EntryRef::List(l)) = e.reference()
                && l != "NONE"
                && !out.contains(&l)
            {
                out.push(l);
            }
        }
        out
    }
}

/// A chain from line `*i` to its `end`; `opened` is the line (from 1) that
/// opened it, for the error.
fn chain(lines: &[&str], i: &mut usize, opened: usize, what: &str) -> Result<Chain, ParseError> {
    let mut out = Chain::default();
    let mut entry = Entry::default();
    while *i < lines.len() {
        let raw = lines[*i];
        *i += 1;
        match keyed(raw).map(|(k, _)| k) {
            Some("more") => {
                out.entries.push(std::mem::take(&mut entry));
                out.mores.push(raw.to_string());
            }
            Some("end") => {
                // `end` right after the header: a list with no entries.
                if !out.entries.is_empty() || !entry.parts.is_empty() {
                    out.entries.push(entry);
                }
                out.end = raw.to_string();
                return Ok(out);
            }
            Some(k @ ("yes" | "no")) => {
                let opened = *i;
                let c = chain(lines, i, opened, &format!("`{k}`"))?;
                entry.parts.push(TreasurePart::Branch {
                    yes: k == "yes",
                    line: raw.to_string(),
                    chain: c,
                });
            }
            _ => entry.parts.push(TreasurePart::Line(raw.to_string())),
        }
    }
    Err(ParseError {
        line: opened,
        message: format!("{what} without `end`"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEXT: &str = "# loot\ntreasureone shop\n\tlist weapons\n\t\tchance 9\nmore\n\tarch bow\n\tyes\n\t\tlist ammo\n\tend\nmore\n\tlist NONE\nend\n\ntreasure weapons\n\tarch sword\nend\ntreasure empty\nend";

    #[test]
    fn reads_lists_and_round_trips() {
        let f = TreasureFile::parse(TEXT).unwrap();
        assert_eq!(f.to_text(), TEXT);
        let lists: Vec<_> = f.lists().collect();
        assert_eq!(lists.len(), 3);
        assert!(lists[0].one);
        assert_eq!(lists[0].name, "shop");
        assert_eq!(lists[0].chain.entries.len(), 3);
        assert_eq!(lists[0].lists_used(), vec!["weapons", "ammo"]);
        let bow = &lists[0].chain.entries[1];
        assert_eq!(bow.reference(), Some(EntryRef::Arch("bow")));
        assert_eq!(
            bow.branch(true).unwrap().entries[0].reference(),
            Some(EntryRef::List("ammo"))
        );
        assert_eq!(lists[0].chain.entries[0].attr("chance"), Some("9"));
        assert!(lists[2].chain.entries.is_empty());
        let crlf = TEXT.replace('\n', "\r\n");
        assert_eq!(TreasureFile::parse(&crlf).unwrap().to_text(), crlf);
    }

    #[test]
    fn wants_end() {
        let e = TreasureFile::parse("treasure a\n\tarch b\n\tyes\n\t\tarch c\nend\n").unwrap_err();
        assert_eq!(e.to_string(), "line 1: `treasure a` without `end`");
    }
}
