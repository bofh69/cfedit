//! Quest files (`.quests`), as the server's QuestLoader reads them:
//!
//! ```text
//! quest scorn/GoblinKing
//! title The Goblin King
//! face quest_generic.111
//! description
//! Kill the goblin king.
//! end_description
//! step 10
//! description
//! I was asked to kill the goblin king.
//! end_description
//! setwhen
//! scorn/OtherQuest 10-20
//! end_setwhen
//! end_step
//! step 20
//! finishes_quest
//! end_step
//! end_quest
//! ```
//!
//! Every line is kept with its terminator, and lines the parser does not
//! know stay where they are, so serialising gives back the exact input.

use crate::text::{keyed, split_lines};
use crate::{ParseError, content};

/// A `description`, `comment` or `setwhen` block.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Block {
    pub kind: String,
    pub start: String,
    pub lines: Vec<String>,
    pub end: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StepPart {
    Line(String),
    Block(Block),
}

/// A `step N` … `end_step`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Step {
    pub head: String,
    /// The step number, if the line has one.
    pub number: Option<i64>,
    pub parts: Vec<StepPart>,
    pub end: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuestPart {
    Line(String),
    Block(Block),
    Step(Step),
}

/// A `quest NAME` … `end_quest`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuestDef {
    pub name: String,
    pub head: String,
    pub parts: Vec<QuestPart>,
    pub end: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuestItem {
    Quest(QuestDef),
    /// A line outside any quest.
    Raw(String),
}

/// A parsed `.quests` file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuestFile {
    pub items: Vec<QuestItem>,
}

/// The line that closes each block.
fn block_end(kind: &str) -> Option<&'static str> {
    match kind {
        "description" => Some("end_description"),
        "comment" => Some("end_comment"),
        "setwhen" => Some("end_setwhen"),
        _ => None,
    }
}

impl Block {
    /// The block's lines, without terminators.
    pub fn text(&self) -> Vec<&str> {
        self.lines.iter().map(|l| content(l)).collect()
    }

    fn write(&self, out: &mut String) {
        out.push_str(&self.start);
        self.lines.iter().for_each(|l| out.push_str(l));
        out.push_str(&self.end);
    }
}

impl Step {
    /// The step's own keyed lines (not those in blocks).
    pub fn attrs(&self) -> impl Iterator<Item = (&str, &str)> {
        self.parts.iter().filter_map(|p| match p {
            StepPart::Line(l) => keyed(l),
            StepPart::Block(_) => None,
        })
    }

    /// Whether reaching this step finishes the quest.
    pub fn finishes(&self) -> bool {
        self.attrs().any(|(k, _)| k == "finishes_quest")
    }

    /// The step's block of `kind` (`description`, `setwhen`).
    pub fn block(&self, kind: &str) -> Option<&Block> {
        self.parts.iter().find_map(|p| match p {
            StepPart::Block(b) if b.kind == kind => Some(b),
            _ => None,
        })
    }

    fn write(&self, out: &mut String) {
        out.push_str(&self.head);
        for p in &self.parts {
            match p {
                StepPart::Line(l) => out.push_str(l),
                StepPart::Block(b) => b.write(out),
            }
        }
        out.push_str(&self.end);
    }
}

impl QuestDef {
    /// The quest's own keyed lines (not those in steps or blocks).
    pub fn attrs(&self) -> impl Iterator<Item = (&str, &str)> {
        self.parts.iter().filter_map(|p| match p {
            QuestPart::Line(l) => keyed(l),
            _ => None,
        })
    }

    /// The first value of `key` (`title`, `face`, `parent`, `restart`).
    pub fn attr(&self, key: &str) -> Option<&str> {
        self.attrs().find(|(k, _)| *k == key).map(|(_, v)| v)
    }

    /// The quest's block of `kind` (`description`, `comment`).
    pub fn block(&self, kind: &str) -> Option<&Block> {
        self.parts.iter().find_map(|p| match p {
            QuestPart::Block(b) if b.kind == kind => Some(b),
            _ => None,
        })
    }

    /// The steps, in file order.
    pub fn steps(&self) -> impl Iterator<Item = &Step> {
        self.parts.iter().filter_map(|p| match p {
            QuestPart::Step(s) => Some(s),
            _ => None,
        })
    }

    fn write(&self, out: &mut String) {
        out.push_str(&self.head);
        for p in &self.parts {
            match p {
                QuestPart::Line(l) => out.push_str(l),
                QuestPart::Block(b) => b.write(out),
                QuestPart::Step(s) => s.write(out),
            }
        }
        out.push_str(&self.end);
    }
}

struct Parser<'a> {
    lines: Vec<&'a str>,
    i: usize,
}

fn error(line: usize, message: String) -> ParseError {
    ParseError { line, message }
}

impl<'a> Parser<'a> {
    fn next(&mut self) -> Option<&'a str> {
        let l = self.lines.get(self.i).copied();
        self.i += 1;
        l
    }

    fn block(&mut self, kind: &str, start: &str) -> Result<Block, ParseError> {
        let opened = self.i;
        let end = block_end(kind).unwrap_or_default();
        let mut out = Block {
            kind: kind.to_string(),
            start: start.to_string(),
            lines: Vec::new(),
            end: String::new(),
        };
        while let Some(raw) = self.next() {
            if content(raw).trim() == end {
                out.end = raw.to_string();
                return Ok(out);
            }
            out.lines.push(raw.to_string());
        }
        Err(error(opened, format!("`{kind}` without `{end}`")))
    }

    fn step(&mut self, head: &str, value: &str) -> Result<Step, ParseError> {
        let opened = self.i;
        let number = (!value.is_empty()
            && value
                .strip_prefix('-')
                .unwrap_or(value)
                .bytes()
                .all(|b| b.is_ascii_digit()))
        .then(|| value.parse().ok())
        .flatten();
        let mut s = Step {
            head: head.to_string(),
            number,
            parts: Vec::new(),
            end: String::new(),
        };
        let unclosed = |line| error(line, format!("`step {value}` without `end_step`"));
        while let Some(raw) = self.next() {
            match keyed(raw).map(|(k, _)| k) {
                Some("end_step") => {
                    s.end = raw.to_string();
                    return Ok(s);
                }
                Some(k @ ("description" | "setwhen")) => {
                    let b = self.block(k, raw)?;
                    s.parts.push(StepPart::Block(b));
                }
                Some("end_quest" | "quest") => return Err(unclosed(self.i)),
                _ => s.parts.push(StepPart::Line(raw.to_string())),
            }
        }
        Err(unclosed(opened))
    }

    fn quest(&mut self, name: &str, head: &str) -> Result<QuestDef, ParseError> {
        let opened = self.i;
        let mut q = QuestDef {
            name: name.to_string(),
            head: head.to_string(),
            parts: Vec::new(),
            end: String::new(),
        };
        let unclosed = |line| error(line, format!("`quest {name}` without `end_quest`"));
        while let Some(raw) = self.next() {
            match keyed(raw) {
                Some(("end_quest", _)) => {
                    q.end = raw.to_string();
                    return Ok(q);
                }
                Some((k @ ("description" | "comment"), _)) => {
                    let b = self.block(k, raw)?;
                    q.parts.push(QuestPart::Block(b));
                }
                Some(("step", v)) => {
                    let s = self.step(raw, v)?;
                    q.parts.push(QuestPart::Step(s));
                }
                Some(("quest", _)) => return Err(unclosed(self.i)),
                _ => q.parts.push(QuestPart::Line(raw.to_string())),
            }
        }
        Err(unclosed(opened))
    }
}

impl QuestFile {
    /// Parses a quest file. Quests, steps and blocks must be closed.
    pub fn parse(text: &str) -> Result<Self, ParseError> {
        let mut p = Parser {
            lines: split_lines(text),
            i: 0,
        };
        let mut items = Vec::new();
        while let Some(raw) = p.next() {
            match keyed(raw) {
                Some(("quest", name)) if !name.is_empty() => {
                    let q = p.quest(name, raw)?;
                    items.push(QuestItem::Quest(q));
                }
                _ => items.push(QuestItem::Raw(raw.to_string())),
            }
        }
        Ok(QuestFile { items })
    }

    /// The file's text; for an unchanged file, the exact input.
    pub fn to_text(&self) -> String {
        let mut out = String::new();
        for item in &self.items {
            match item {
                QuestItem::Raw(l) => out.push_str(l),
                QuestItem::Quest(q) => q.write(&mut out),
            }
        }
        out
    }

    /// The quests, in file order.
    pub fn quests(&self) -> impl Iterator<Item = &QuestDef> {
        self.items.iter().filter_map(|i| match i {
            QuestItem::Quest(q) => Some(q),
            QuestItem::Raw(_) => None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEXT: &str = "# quests\nquest scorn/King\ntitle The King\ndescription\nKill him.\nend_description\nstep 10\ndescription\nGo.\nend_description\nsetwhen\nscorn/Other 10-20\nend_setwhen\nend_step\nstep 20\nfinishes_quest\nend_step\nend_quest\n\nquest b\nstep x\nend_step\nend_quest";

    #[test]
    fn reads_quests_and_round_trips() {
        let f = QuestFile::parse(TEXT).unwrap();
        assert_eq!(f.to_text(), TEXT);
        let qs: Vec<_> = f.quests().collect();
        assert_eq!(qs.len(), 2);
        assert_eq!(qs[0].name, "scorn/King");
        assert_eq!(qs[0].attr("title"), Some("The King"));
        assert_eq!(
            qs[0].block("description").unwrap().text(),
            vec!["Kill him."]
        );
        let steps: Vec<_> = qs[0].steps().collect();
        assert_eq!(
            steps.iter().map(|s| s.number).collect::<Vec<_>>(),
            vec![Some(10), Some(20)]
        );
        assert!(!steps[0].finishes());
        assert!(steps[1].finishes());
        assert_eq!(
            steps[0].block("setwhen").unwrap().text(),
            vec!["scorn/Other 10-20"]
        );
        assert_eq!(qs[1].steps().next().unwrap().number, None);
        let crlf = TEXT.replace('\n', "\r\n");
        assert_eq!(QuestFile::parse(&crlf).unwrap().to_text(), crlf);
    }

    #[test]
    fn wants_ends() {
        let e = QuestFile::parse("quest a\nstep 1\nend_quest\n").unwrap_err();
        assert_eq!(e.to_string(), "line 3: `step 1` without `end_step`");
        let e = QuestFile::parse("quest a\ndescription\nx\n").unwrap_err();
        assert_eq!(
            e.to_string(),
            "line 2: `description` without `end_description`"
        );
    }
}
