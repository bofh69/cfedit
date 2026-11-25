use crate::{BLOCKS, Document, Field, FileKind, Item, Keyword, Object, content};

/// A syntax error, with the 1-based line number where it was found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError {
    pub line: usize,
    pub message: String,
}

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "line {}: {}", self.line, self.message)
    }
}

impl std::error::Error for ParseError {}

/// Splits text into lines, each keeping its terminator. A final line
/// without a terminator is kept as it is.
fn split_lines(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

/// Splits `arch NAME` / `Object NAME` into the keyword and the name.
fn object_head(line: &str) -> Option<(Keyword, String)> {
    let (word, rest) = line.split_once(' ')?;
    let keyword = match word {
        "arch" => Keyword::Arch,
        "Object" => Keyword::Object,
        _ => return None,
    };
    let name = rest.trim();
    (!name.is_empty()).then(|| (keyword, name.to_string()))
}

/// How deeply inventories may nest. Real maps go a few levels deep; the
/// limit keeps a crafted file from overflowing the stack (the parser, and
/// everything that walks the objects, recurses once per level).
pub const MAX_DEPTH: usize = 64;

struct Parser<'a> {
    lines: Vec<&'a str>,
    pos: usize,
}

impl<'a> Parser<'a> {
    fn error(&self, line: usize, message: impl Into<String>) -> ParseError {
        ParseError {
            line,
            message: message.into(),
        }
    }

    /// Parses an object whose head line is at `self.pos`, `depth` levels
    /// inside other objects.
    fn object(
        &mut self,
        keyword: Keyword,
        name: String,
        depth: usize,
    ) -> Result<Object, ParseError> {
        let start = self.pos;
        if depth > MAX_DEPTH {
            return Err(self.error(
                start + 1,
                format!("objects nested more than {MAX_DEPTH} deep"),
            ));
        }
        let head = self.lines[self.pos].to_string();
        self.pos += 1;
        let mut body = Vec::new();
        while self.pos < self.lines.len() {
            let raw = self.lines[self.pos];
            let line = content(raw);
            let trimmed = line.trim();
            if trimmed == "end" {
                self.pos += 1;
                return Ok(Object {
                    keyword,
                    name,
                    head,
                    body,
                    end: raw.to_string(),
                });
            }
            if let Some((kw, inv_name)) = object_head(line) {
                if kw == Keyword::Object {
                    return Err(self.error(self.pos + 1, "`Object` inside an object"));
                }
                body.push(Field::Inventory(self.object(kw, inv_name, depth + 1)?));
                continue;
            }
            if let Some(&(key, end_key)) = BLOCKS.iter().find(|(k, _)| *k == trimmed) {
                let block_start = self.pos;
                self.pos += 1;
                let mut lines = Vec::new();
                loop {
                    let Some(&l) = self.lines.get(self.pos) else {
                        return Err(
                            self.error(block_start + 1, format!("`{key}` without `{end_key}`"))
                        );
                    };
                    self.pos += 1;
                    if content(l).trim() == end_key {
                        body.push(Field::Block {
                            key: key.to_string(),
                            start: raw.to_string(),
                            lines,
                            end: l.to_string(),
                        });
                        break;
                    }
                    lines.push(l.to_string());
                }
                continue;
            }
            self.pos += 1;
            if trimmed.is_empty() || trimmed.starts_with('#') {
                body.push(Field::Raw(raw.to_string()));
                continue;
            }
            let (key, value) = match line.split_once(' ') {
                Some((k, v)) => (k.to_string(), Some(v.to_string())),
                None => (line.to_string(), None),
            };
            body.push(Field::Attr {
                key,
                value,
                raw: raw.to_string(),
            });
        }
        Err(self.error(start + 1, format!("object `{name}` without `end`")))
    }
}

/// Detects the file kind from the first object line, if any.
fn detect(lines: &[&str]) -> Option<FileKind> {
    lines
        .iter()
        .map(|l| content(l))
        .find_map(|l| match object_head(l) {
            Some((Keyword::Arch, _)) => Some(FileKind::Map),
            Some((Keyword::Object, _)) => Some(FileKind::Arch),
            None => None,
        })
}

/// Parses a map or arch file, detecting the kind from the first object.
/// Returns `Ok(None)` for text that holds no objects (so it is not a map or
/// arch file).
pub fn parse(text: &str) -> Result<Option<Document>, ParseError> {
    match detect(&split_lines(text)) {
        Some(kind) => parse_as(text, kind).map(Some),
        None => Ok(None),
    }
}

/// Parses text as the given kind, e.g. an `.arc` file that may hold only
/// comments.
pub fn parse_as(text: &str, kind: FileKind) -> Result<Document, ParseError> {
    let lines = split_lines(text);
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut p = Parser { lines, pos: 0 };
    let mut items = Vec::new();
    while p.pos < p.lines.len() {
        let raw = p.lines[p.pos];
        let line = content(raw);
        if let Some((kw, name)) = object_head(line) {
            items.push(Item::Object(p.object(kw, name, 0)?));
        } else if line.trim() == "More" {
            items.push(Item::More(raw.to_string()));
            p.pos += 1;
        } else {
            items.push(Item::Raw(raw.to_string()));
            p.pos += 1;
        }
    }
    Ok(Document {
        kind,
        items,
        newline,
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn deep_nesting_is_an_error_not_a_crash() {
        let depth = 100_000;
        let text = format!(
            "arch map\nend\n{}{}",
            "arch a\n".repeat(depth),
            "end\n".repeat(depth)
        );
        let err = super::parse(&text).unwrap_err();
        assert!(err.message.contains("nested"), "{err}");
        // A few levels, as in real maps, are fine.
        let ok = format!(
            "arch map\nend\n{}{}",
            "arch a\n".repeat(5),
            "end\n".repeat(5)
        );
        assert!(super::parse(&ok).is_ok());
    }

    use super::*;

    const MAP: &str = "arch map\nname Test\nwidth 2\nheight 2\nmsg\nhello\n\nworld\nendmsg\nend\narch floor\nend\narch chest\nx 1\ny 1\narch sword\nend\nend\n";

    #[test]
    fn map_round_trips() {
        let doc = parse(MAP).unwrap().unwrap();
        assert_eq!(doc.kind, FileKind::Map);
        assert_eq!(doc.to_text(), MAP);
    }

    #[test]
    fn map_structure() {
        let doc = parse(MAP).unwrap().unwrap();
        let objs: Vec<_> = doc.objects().collect();
        assert_eq!(objs.len(), 3);
        assert_eq!(objs[0].attr("name"), Some("Test"));
        assert_eq!(objs[0].block("msg").as_deref(), Some("hello\n\nworld"));
        assert_eq!(objs[2].int_attr("x", 0), 1);
        assert_eq!(objs[2].inventory().next().unwrap().name, "sword");
    }

    #[test]
    fn arch_file_with_more_and_comments() {
        let text = "# a comment\nObject big\nface big.111\nend\nMore\nObject big_2\nx 1\nend\n";
        let doc = parse(text).unwrap().unwrap();
        assert_eq!(doc.kind, FileKind::Arch);
        assert!(matches!(doc.items[0], Item::Raw(_)));
        assert!(matches!(doc.items[2], Item::More(_)));
        assert_eq!(doc.to_text(), text);
    }

    #[test]
    fn crlf_and_missing_final_newline() {
        let text = "arch map\r\nwidth 1\r\nend\r\narch floor\r\nend";
        let doc = parse(text).unwrap().unwrap();
        assert_eq!(doc.newline, "\r\n");
        assert_eq!(doc.to_text(), text);
    }

    #[test]
    fn set_attr_changes_only_that_line() {
        let mut doc = parse(MAP).unwrap().unwrap();
        let nl = doc.newline;
        let header = doc.objects_mut().next().unwrap();
        header.set_attr("width", "3", nl);
        header.set_attr("outdoor", "1", nl);
        assert!(header.remove_attr("height"));
        let out = doc.to_text();
        assert!(out.contains("width 3\n"));
        assert!(out.contains("endmsg\noutdoor 1\nend\n"));
        assert!(!out.contains("height"));
    }

    #[test]
    fn errors_have_line_numbers() {
        let e = parse("arch map\nwidth 1\n").unwrap_err();
        assert_eq!(e.line, 1);
        let e = parse("arch map\nmsg\nhi\n").unwrap_err();
        assert_eq!(e.line, 2);
    }

    #[test]
    fn commented_out_arch_file() {
        let text = "# all gone\n#Object x\n#end\n";
        assert_eq!(parse(text).unwrap(), None);
        let doc = parse_as(text, FileKind::Arch).unwrap();
        assert_eq!(doc.objects().count(), 0);
        assert_eq!(doc.to_text(), text);
    }

    #[test]
    fn plain_text_is_not_a_document() {
        assert_eq!(parse("Welcome to Crossfire!\n").unwrap(), None);
    }
}
