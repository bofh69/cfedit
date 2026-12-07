//! The checks run on a saved file, per kind: what would not work in the
//! game (errors) or is very likely a mistake (warnings), each on its line
//! where it has one.
//!
//! - Maps: they parse; objects lie inside `width` × `height`; every arch
//!   exists; faces, animations and treasure lists exist; exits lead to maps
//!   that exist (a warning).
//! - Arch files: they parse; `Object` names are unique in the file and not
//!   defined in another file; the arches, faces, animations and treasure
//!   lists they name exist.
//! - Face files: the faces and animation frames they name have images.
//! - Treasure lists: they parse; the arches and lists they name exist.
//! - Quests: they parse. Dialogues: valid JSON of the dialogue shape.
//! - Images: a PNG, a multiple of 32 pixels each way, named
//!   `name.set.NNN.png` (warnings, but for not being a PNG).
//!
//! What exists is asked of [`Names`], which the caller builds from the
//! repositories and the user's own copies. Python is checked by the
//! server, which runs the interpreter.

use crate::text::{keyed, split_lines};
use crate::{Document, Field, FileKind, Item, Keyword, Object, content, parse_as};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Error,
    Warning,
}

/// A problem in a file, on a line (from 1) or the whole file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Problem {
    pub line: Option<usize>,
    pub level: Level,
    pub message: String,
}

impl Problem {
    pub fn error(line: Option<usize>, message: impl Into<String>) -> Self {
        Problem {
            line,
            level: Level::Error,
            message: message.into(),
        }
    }

    pub fn warning(line: Option<usize>, message: impl Into<String>) -> Self {
        Problem {
            line,
            level: Level::Warning,
            message: message.into(),
        }
    }
}

/// What exists, as the checks ask it. Answer `true` for what cannot be
/// told (no arch repository, say), so nothing is reported for it.
pub trait Names {
    fn arch(&self, name: &str) -> bool;
    /// An arch's object type, when it has one.
    fn arch_type(&self, name: &str) -> Option<i64>;
    /// The file that defines an arch, if it is known.
    fn arch_file(&self, name: &str) -> Option<String>;
    /// Whether a face has an image.
    fn face(&self, name: &str) -> bool;
    fn animation(&self, name: &str) -> bool;
    fn treasure(&self, name: &str) -> bool;
    /// Whether a map exists (`maps/…`); `None` when it cannot be told.
    fn map(&self, path: &str) -> Option<bool>;
}

/// Object types whose `slaying` is a map path.
const EXIT: i64 = 66;
const TELEPORTER: i64 = 41;

/// An object with the line it starts on and the lines of its attributes.
struct Located<'a> {
    object: &'a Object,
    line: usize,
    attrs: Vec<(usize, &'a str, &'a str)>,
    /// 0 for objects on the map (or in the arch file), more inside them.
    depth: usize,
}

fn locate<'a>(o: &'a Object, line: &mut usize, depth: usize, out: &mut Vec<Located<'a>>) {
    let at = out.len();
    out.push(Located {
        object: o,
        line: *line,
        attrs: Vec::new(),
        depth,
    });
    *line += 1;
    for f in &o.body {
        match f {
            Field::Attr { key, value, .. } => {
                out[at]
                    .attrs
                    .push((*line, key, value.as_deref().unwrap_or("").trim()));
                *line += 1;
            }
            Field::Block { lines, end, .. } => {
                *line += 1 + lines.len() + usize::from(!end.is_empty());
            }
            Field::Inventory(inner) => locate(inner, line, depth + 1, out),
            Field::Raw(_) => *line += 1,
        }
    }
    if !o.end.is_empty() {
        *line += 1;
    }
}

/// Every object of a document, in file order, with its lines.
fn located(doc: &Document) -> Vec<Located<'_>> {
    let mut out = Vec::new();
    let mut line = 1;
    for item in &doc.items {
        match item {
            Item::Object(o) => locate(o, &mut line, 0, &mut out),
            Item::More(_) | Item::Raw(_) => line += 1,
        }
    }
    out
}

/// Resolves an exit path the way the server does: `/a/b` from the maps
/// root, anything else from the map's own folder. `current` starts with
/// the repository's mount. `None` for paths that leave the root.
pub fn resolve_map_path(current: &str, target: &str) -> Option<String> {
    let mut parts = current.split('/');
    let mount = parts.next()?;
    let mut base: Vec<&str> = if target.starts_with('/') {
        Vec::new()
    } else {
        let mut v: Vec<&str> = parts.collect();
        v.pop();
        v
    };
    for seg in target.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                base.pop()?;
            }
            s => base.push(s),
        }
    }
    (!base.is_empty()).then(|| format!("{mount}/{}", base.join("/")))
}

/// Problems with the arches, faces, animations and lists objects name.
fn reference_problems(
    objects: &[Located<'_>],
    names: &dyn Names,
    own: &BTreeSet<&str>,
    out: &mut Vec<Problem>,
) {
    let arch = |n: &str| names.arch(n) || own.contains(n);
    for l in objects {
        let o = l.object;
        if o.keyword == Keyword::Arch && o.name != "map" && !arch(&o.name) {
            out.push(Problem::error(
                Some(l.line),
                format!("No arch is named {}.", o.name),
            ));
        }
        for &(line, key, value) in &l.attrs {
            if value.is_empty() {
                continue;
            }
            let missing = match key {
                "other_arch" if !arch(value) => Some("arch"),
                "face" if !names.face(value) => Some("image for the face"),
                "animation" if value != "NONE" && !names.animation(value) => Some("animation"),
                "randomitems" if !value.eq_ignore_ascii_case("none") && !names.treasure(value) => {
                    Some("treasure list")
                }
                _ => None,
            };
            if let Some(what) = missing {
                let message = format!("There is no {what} {value}.");
                // An object without its face is drawn blank; one without
                // its arch is not made at all.
                out.push(if key == "other_arch" {
                    Problem::error(Some(line), message)
                } else {
                    Problem::warning(Some(line), message)
                });
            }
        }
    }
}

fn attr<'a>(l: &Located<'a>, key: &str) -> Option<(usize, &'a str)> {
    l.attrs
        .iter()
        .find(|(_, k, _)| *k == key)
        .map(|&(line, _, v)| (line, v))
}

/// Checks a map's text.
pub fn check_map(path: &str, text: &str, names: &dyn Names) -> Vec<Problem> {
    let doc = match parse_as(text, FileKind::Map) {
        Ok(d) => d,
        Err(e) => return vec![Problem::error(Some(e.line), e.message)],
    };
    let objects = located(&doc);
    let mut out = Vec::new();
    let Some(header) = objects.first().filter(|l| l.object.name == "map") else {
        return vec![Problem::error(Some(1), "A map starts with `arch map`.")];
    };
    let width = header.object.int_attr("width", 16);
    let height = header.object.int_attr("height", 16);
    if width < 1 || height < 1 {
        out.push(Problem::error(
            Some(header.line),
            format!("The map is {width} × {height}: both must be at least 1."),
        ));
    }
    reference_problems(&objects[1..], names, &BTreeSet::new(), &mut out);
    for l in objects[1..].iter().filter(|l| l.depth == 0) {
        let o = l.object;
        let (x, y) = (o.int_attr("x", 0), o.int_attr("y", 0));
        if x < 0 || y < 0 || x >= width || y >= height {
            out.push(Problem::error(
                Some(l.line),
                format!(
                    "{} is at {x}, {y}, outside the map ({width} × {height}).",
                    o.name
                ),
            ));
        }
        let kind = attr(l, "type")
            .and_then(|(_, v)| v.parse().ok())
            .or_else(|| names.arch_type(&o.name));
        if !matches!(kind, Some(EXIT | TELEPORTER)) {
            continue;
        }
        let Some((line, slaying)) = attr(l, "slaying").filter(|(_, v)| !v.is_empty()) else {
            continue;
        };
        if slaying.starts_with("/!") || slaying.starts_with("/random/") || slaying.starts_with('~')
        {
            continue;
        }
        match resolve_map_path(path, slaying) {
            None => out.push(Problem::error(
                Some(line),
                format!("The exit path {slaying} leads out of the maps."),
            )),
            Some(p) if names.map(&p) == Some(false) => out.push(Problem::warning(
                Some(line),
                format!("The exit leads to {p}, which does not exist."),
            )),
            Some(_) => {}
        }
    }
    out
}

/// Checks an arch file's text. `path` is its own path, so that arches it
/// defines itself are not counted as defined elsewhere.
pub fn check_arch(path: &str, text: &str, names: &dyn Names) -> Vec<Problem> {
    let doc = match parse_as(text, FileKind::Arch) {
        Ok(d) => d,
        Err(e) => return vec![Problem::error(Some(e.line), e.message)],
    };
    let objects = located(&doc);
    let mut out = Vec::new();
    let mut seen: BTreeMap<&str, usize> = BTreeMap::new();
    for l in objects
        .iter()
        .filter(|l| l.object.keyword == Keyword::Object)
    {
        let name = l.object.name.as_str();
        if let Some(first) = seen.get(name) {
            out.push(Problem::error(
                Some(l.line),
                format!("{name} is defined twice in this file (first on line {first})."),
            ));
            continue;
        }
        seen.insert(name, l.line);
        if let Some(other) = names.arch_file(name).filter(|f| f != path) {
            out.push(Problem::error(
                Some(l.line),
                format!("{name} is already defined in {other}."),
            ));
        }
    }
    let own: BTreeSet<&str> = seen.keys().copied().collect();
    reference_problems(&objects, names, &own, &mut out);
    out
}

/// Checks a face file: every face and animation frame has an image.
pub fn check_face(text: &str, names: &dyn Names) -> Vec<Problem> {
    let mut out = Vec::new();
    let mut in_animation = false;
    let mut in_face = false;
    for (i, raw) in split_lines(text).into_iter().enumerate() {
        let line = content(raw).trim();
        let n = Some(i + 1);
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if in_animation {
            if line == "mina" {
                in_animation = false;
            } else if !line.starts_with("facings ") && !names.face(line) {
                out.push(Problem::warning(
                    n,
                    format!("There is no image for the frame {line}."),
                ));
            }
        } else if in_face {
            if line == "end" {
                in_face = false;
            }
        } else if line.starts_with("animation ") {
            in_animation = true;
        } else if let Some(name) = line.strip_prefix("face ") {
            in_face = true;
            let name = name.trim();
            if !names.face(name) {
                out.push(Problem::warning(
                    n,
                    format!("There is no image for the face {name}."),
                ));
            }
        }
    }
    if in_animation {
        out.push(Problem::error(
            None,
            "An animation has no `mina` to end it.",
        ));
    }
    out
}

/// Checks a treasure file: it parses, and its arches and lists exist.
pub fn check_treasure(text: &str, names: &dyn Names) -> Vec<Problem> {
    let file = match crate::treasure::TreasureFile::parse(text) {
        Ok(f) => f,
        Err(e) => return vec![Problem::error(Some(e.line), e.message)],
    };
    let own: BTreeSet<&str> = file.lists().map(|l| l.name.as_str()).collect();
    let mut out = Vec::new();
    for (i, raw) in split_lines(text).into_iter().enumerate() {
        let Some((key, value)) = keyed(raw) else {
            continue;
        };
        let n = Some(i + 1);
        match key {
            "arch" if !names.arch(value) => {
                out.push(Problem::error(n, format!("No arch is named {value}.")))
            }
            "list" if value != "NONE" && !own.contains(value) && !names.treasure(value) => out
                .push(Problem::error(
                    n,
                    format!("No treasure list is named {value}."),
                )),
            _ => {}
        }
    }
    out
}

/// Checks a PNG: its signature, size and name.
pub fn check_png(path: &str, bytes: &[u8]) -> Vec<Problem> {
    const SIG: &[u8] = b"\x89PNG\r\n\x1a\n";
    if bytes.len() < 24 || !bytes.starts_with(SIG) {
        return vec![Problem::error(None, "This is not a PNG.")];
    }
    let mut out = Vec::new();
    let word = |i: usize| u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
    let (w, h) = (word(16), word(20));
    if w % 32 != 0 || h % 32 != 0 {
        out.push(Problem::warning(
            None,
            format!("It is {w} × {h}: faces are a multiple of 32 pixels each way."),
        ));
    }
    let file = path.rsplit('/').next().unwrap_or(path);
    let parts: Vec<&str> = file.trim_end_matches(".png").split('.').collect();
    if parts.len() < 3 || parts.iter().any(|p| p.is_empty()) {
        out.push(Problem::warning(
            None,
            "Images are named name.set.frame.png (like chest.base.111.png) to be a face.",
        ));
    }
    out
}

/// Checks a file by its path. Python and other text files have no checks
/// here.
pub fn check_file(path: &str, bytes: &[u8], names: &dyn Names) -> Vec<Problem> {
    if path.ends_with(".png") {
        return check_png(path, bytes);
    }
    let Ok(text) = std::str::from_utf8(bytes) else {
        return vec![Problem::error(None, "The file is not UTF-8 text.")];
    };
    if text.starts_with("arch map") {
        return check_map(path, text, names);
    }
    let ext = path
        .rsplit('/')
        .next()
        .and_then(|f| f.rsplit_once('.'))
        .map(|(_, e)| e);
    match ext {
        Some("arc") => check_arch(path, text, names),
        Some("face") => check_face(text, names),
        Some("trs") => check_treasure(text, names),
        Some("quests") => match crate::quests::QuestFile::parse(text) {
            Ok(_) => Vec::new(),
            Err(e) => vec![Problem::error(Some(e.line), e.message)],
        },
        Some("msg") => match crate::dialogue::Dialogue::parse(text) {
            Ok(d) => d
                .problems
                .into_iter()
                .map(|p| Problem::error(None, p))
                .collect(),
            Err(e) => vec![Problem::error(
                Some(e.line()),
                format!("Not valid JSON: {e}"),
            )],
        },
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake;

    impl Names for Fake {
        fn arch(&self, name: &str) -> bool {
            ["grass", "exit", "chest", "wall"].contains(&name)
        }
        fn arch_type(&self, name: &str) -> Option<i64> {
            (name == "exit").then_some(66)
        }
        fn arch_file(&self, name: &str) -> Option<String> {
            (name == "chest").then(|| "arch/misc/chest.arc".into())
        }
        fn face(&self, name: &str) -> bool {
            name == "grass.111"
        }
        fn animation(&self, name: &str) -> bool {
            name == "walk"
        }
        fn treasure(&self, name: &str) -> bool {
            name == "orc"
        }
        fn map(&self, path: &str) -> Option<bool> {
            Some(path == "maps/a/there")
        }
    }

    fn lines(p: &[Problem]) -> Vec<(Option<usize>, Level)> {
        p.iter().map(|p| (p.line, p.level)).collect()
    }

    #[test]
    fn checks_a_map() {
        let map = "arch map\nwidth 3\nheight 2\nmsg\nhi\nendmsg\nend\n\
            arch grass\nface grass.111\nend\n\
            arch nosuch\nx 1\nend\n\
            arch grass\nface nope.111\nanimation nope\nrandomitems nope\nx 3\nend\n\
            arch exit\nslaying there\narch chest\nother_arch nope\nend\nend\n\
            arch exit\nslaying /a/gone\nend\n\
            arch exit\nslaying ../../..\nend\n\
            arch exit\nslaying /!\nend\n";
        let p = check_map("maps/a/here", map, &Fake);
        assert_eq!(
            p.iter().map(|p| p.message.as_str()).collect::<Vec<_>>(),
            vec![
                "No arch is named nosuch.",
                "There is no image for the face nope.111.",
                "There is no animation nope.",
                "There is no treasure list nope.",
                "There is no arch nope.",
                "grass is at 3, 0, outside the map (3 × 2).",
                "The exit leads to maps/a/gone, which does not exist.",
                "The exit path ../../.. leads out of the maps.",
            ]
        );
        assert_eq!(
            lines(&p),
            vec![
                (Some(11), Level::Error),
                (Some(15), Level::Warning),
                (Some(16), Level::Warning),
                (Some(17), Level::Warning),
                (Some(23), Level::Error),
                (Some(14), Level::Error),
                (Some(27), Level::Warning),
                (Some(30), Level::Error),
            ]
        );
        let p = check_map("maps/a/here", "arch map\nend\narch grass\n", &Fake);
        assert_eq!(lines(&p), vec![(Some(3), Level::Error)]);
    }

    #[test]
    fn checks_an_arch_file() {
        let arc = "Object mine\nface grass.111\nend\nMore\nObject mine_2\nend\n\
            Object chest\nend\nObject mine\narch mine_2\nend\nend\n";
        let p = check_arch("arch/x.arc", arc, &Fake);
        assert_eq!(
            p.iter()
                .map(|p| (p.line, p.message.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (Some(7), "chest is already defined in arch/misc/chest.arc."),
                (
                    Some(9),
                    "mine is defined twice in this file (first on line 1)."
                ),
            ]
        );
        assert!(check_arch("arch/misc/chest.arc", "Object chest\nend\n", &Fake).is_empty());
    }

    #[test]
    fn checks_faces_treasures_and_images() {
        let face = "face grass.111\nmagicmap green\nend\nface gone.111\nend\n\
            animation walk\nfacings 2\ngrass.111\ngone.112\nmina\n";
        assert_eq!(
            lines(&check_face(face, &Fake)),
            vec![(Some(4), Level::Warning), (Some(9), Level::Warning)]
        );
        let trs = "treasure a\n\tarch chest\nmore\n\tarch nope\nmore\n\tlist b\nmore\n\tlist c\nend\ntreasure b\n\tlist orc\nend\n";
        assert_eq!(
            check_treasure(trs, &Fake)
                .iter()
                .map(|p| (p.line, p.message.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (Some(4), "No arch is named nope."),
                (Some(8), "No treasure list is named c.")
            ]
        );
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend([0, 0, 0, 32, 0, 0, 0, 40]);
        assert_eq!(check_png("arch/a/b.png", &png).len(), 2);
        assert!(check_png("arch/a/b.base.111.png", &png[..24]).len() == 1);
        assert_eq!(
            check_png("x.png", b"GIF89a")[0].message,
            "This is not a PNG."
        );
    }

    #[test]
    fn checks_by_path() {
        assert_eq!(check_file("maps/x.msg", b"{", &Fake)[0].level, Level::Error);
        assert!(check_file("maps/x.py", b"x = (", &Fake).is_empty());
        assert_eq!(
            check_file("maps/x", b"\xff", &Fake)[0].message,
            "The file is not UTF-8 text."
        );
    }
}
