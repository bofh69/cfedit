//! The structural diff as text for a terminal, worded as in the web app.

use cf_formats::diff::{
    AttrChange, Change, CommentChange, DetailedDiff, ObjectChange, StructureDiff,
};

#[derive(Clone, Copy)]
pub enum Style {
    Plain,
    Bold,
    Added,
    Removed,
    Changed,
    Place,
}

/// The output, with or without colour.
pub struct Out {
    pub bytes: Vec<u8>,
    color: bool,
}

impl Out {
    pub fn new(color: bool) -> Out {
        Out {
            bytes: Vec::new(),
            color,
        }
    }

    /// One line, without its line ending.
    pub fn line(&mut self, style: Style, line: &[u8]) {
        let code: &[u8] = match style {
            Style::Plain => b"",
            Style::Bold => b"\x1b[1m",
            Style::Added => b"\x1b[32m",
            Style::Removed => b"\x1b[31m",
            Style::Changed => b"\x1b[33m",
            Style::Place => b"\x1b[36m",
        };
        let code = if self.color { code } else { b"" };
        self.bytes.extend_from_slice(code);
        self.bytes.extend_from_slice(line);
        if !code.is_empty() {
            self.bytes.extend_from_slice(b"\x1b[m");
        }
        self.bytes.push(b'\n');
    }

    pub fn title(&mut self, line: &str) {
        self.line(Style::Bold, line.as_bytes());
    }

    fn indented(&mut self, style: Style, depth: usize, line: &str) {
        self.line(style, format!("{}{line}", "  ".repeat(depth)).as_bytes());
    }
}

/// Text from a file, for one line of output: control characters (which
/// could steer the terminal) are escaped.
pub fn shown(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if c.is_control() && c != '\t' {
            out.extend(c.escape_default());
        } else {
            out.push(c);
        }
    }
    out
}

/// An attribute's value; quoted when it is empty or has spaces at an end,
/// which would not show.
fn value(v: &Option<String>) -> String {
    match v {
        None => "(none)".to_string(),
        Some(v) if v.is_empty() || v.trim() != v => format!("\"{}\"", shown(v)),
        Some(v) => shown(v),
    }
}

/// Writes the changes. `whole`: the file itself was added or removed.
/// Returns whether there were any.
pub fn structure(out: &mut Out, d: &DetailedDiff, whole: bool) -> bool {
    let many = |n: usize, one: &str, more: &str| {
        format!("{n} {} changed", if n == 1 { one } else { more })
    };
    if !d.comments.is_empty() {
        out.title("Comments outside objects");
        comments(out, 1, &d.comments);
    }
    let listed = match &d.structure {
        StructureDiff::Map { header, tiles } => {
            let has_header = !header.is_empty() || !d.header_comments.is_empty();
            if has_header {
                out.title("Map header");
                comments(out, 1, &d.header_comments);
                header.iter().for_each(|a| attribute(out, 1, a, whole));
            }
            if !tiles.is_empty() {
                out.title(&many(tiles.len(), "tile", "tiles"));
            }
            for t in tiles {
                out.indented(Style::Place, 1, &format!("Tile {}, {}", t.x, t.y));
                t.objects.iter().for_each(|o| object(out, 2, o));
            }
            has_header || !tiles.is_empty()
        }
        StructureDiff::Arch { arches } => {
            if !arches.is_empty() {
                out.title(&many(arches.len(), "arch", "arches"));
            }
            arches.iter().for_each(|o| object(out, 1, o));
            !arches.is_empty()
        }
    };
    listed || !d.comments.is_empty()
}

fn comments(out: &mut Out, depth: usize, list: &[CommentChange]) {
    for c in list {
        let (style, sign) = match c.change {
            Change::Removed => (Style::Removed, '-'),
            _ => (Style::Added, '+'),
        };
        out.indented(style, depth, &format!("{sign} {}", shown(&c.text)));
    }
}

fn object(out: &mut Out, depth: usize, o: &ObjectChange) {
    let (style, sign, word) = match o.change {
        Change::Added => (Style::Added, '+', "added"),
        Change::Removed => (Style::Removed, '-', "removed"),
        Change::Changed => (Style::Changed, '~', "changed"),
    };
    let mut line = format!("{sign} {word} {}", shown(&o.arch));
    if let Some(name) = &o.name {
        line += &format!(" \"{}\"", shown(name));
    }
    if o.moved {
        line += " (moved in the stack)";
    } else if o.change == Change::Changed
        && o.attrs.is_empty()
        && o.comments.is_empty()
        && o.inventory.is_empty()
    {
        line += " (only the layout of its lines)";
    }
    out.indented(style, depth, &line);
    comments(out, depth + 2, &o.comments);
    let whole = o.change != Change::Changed;
    o.attrs
        .iter()
        .for_each(|a| attribute(out, depth + 2, a, whole));
    if !o.inventory.is_empty() {
        out.indented(Style::Plain, depth + 2, "In its inventory:");
        o.inventory.iter().for_each(|i| object(out, depth + 3, i));
    }
}

/// `whole`: it is listed as part of something added or removed, so its
/// value is enough.
fn attribute(out: &mut Out, depth: usize, a: &AttrChange, whole: bool) {
    let key = shown(&a.key);
    let has_lines = |v: &Option<String>| v.as_ref().is_some_and(|v| v.contains('\n'));
    if has_lines(&a.from) || has_lines(&a.to) {
        out.indented(Style::Plain, depth, &format!("{key}:"));
        return block(out, depth + 1, a);
    }
    match (&a.from, &a.to) {
        (None, to) if whole => out.indented(Style::Added, depth, &format!("{key}: {}", value(to))),
        (from, None) if whole => {
            out.indented(Style::Removed, depth, &format!("{key}: {}", value(from)))
        }
        (from, to) => {
            let line = format!("{key}: {} → {}", value(from), value(to));
            out.indented(Style::Plain, depth, &line);
        }
    }
}

/// A text of several lines: the lines from the first that differs to the
/// last.
fn block(out: &mut Out, depth: usize, a: &AttrChange) {
    let lines = |v: &Option<String>| -> Vec<String> {
        v.iter()
            .flat_map(|v| v.split('\n').map(str::to_string))
            .collect()
    };
    let (from, to) = (lines(&a.from), lines(&a.to));
    let same = from.iter().zip(&to).take_while(|(x, y)| x == y).count();
    let same_end = from[same..]
        .iter()
        .rev()
        .zip(to[same..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let unchanged = |out: &mut Out, n: usize| {
        if n > 0 {
            let s = if n == 1 { "" } else { "s" };
            out.indented(Style::Plain, depth, &format!("  ({n} line{s} the same)"));
        }
    };
    unchanged(out, same);
    for l in &from[same..from.len() - same_end] {
        out.indented(Style::Removed, depth, &format!("- {}", shown(l)));
    }
    for l in &to[same..to.len() - same_end] {
        out.indented(Style::Added, depth, &format!("+ {}", shown(l)));
    }
    unchanged(out, same_end);
}
