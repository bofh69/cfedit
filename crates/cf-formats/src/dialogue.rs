//! NPC dialogues (`.msg` under `maps/`): JSON, as the maps'
//! `python/dialog` scripts read it.
//!
//! ```json
//! {
//!   "location": "scorn/guard",
//!   "rules": [
//!     {"match": ["hello"], "pre": [["quest", "q", "10"]],
//!      "post": [["quest", "q", "20"]], "msg": ["Hi."],
//!      "replies": [["bye", "Bye.", "0"]]}
//!   ]
//! }
//! ```
//!
//! Dialogues are read, not rewritten: the editor in the browser keeps the
//! file's own layout when it changes a value.

use serde_json::Value;

/// A condition or effect: its name, then its arguments.
pub type DialogueStep = Vec<String>;

/// A rule, tried in order: when the player says one of `words` and every
/// `pre` holds, the NPC says one of `msg` and every `post` is done.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct DialogueRule {
    pub comment: Option<String>,
    /// `match`: what the player says (`*` for anything).
    pub words: Vec<String>,
    pub pre: Vec<DialogueStep>,
    pub post: Vec<DialogueStep>,
    pub msg: Vec<String>,
    /// `[word, text, type]`: what the player is offered to say.
    pub replies: Vec<Vec<String>>,
    /// Other dialogue files to read rules from, when `pre` holds.
    pub include: Vec<String>,
}

/// A dialogue file.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Dialogue {
    /// Where the player's tokens for this dialogue are kept.
    pub location: Option<String>,
    pub rules: Vec<DialogueRule>,
    /// What does not have the shape the scripts read; those parts are left
    /// out of `rules`.
    pub problems: Vec<String>,
}

/// The rule keys the scripts read.
const RULE_KEYS: &[&str] = &[
    "comment", "match", "pre", "post", "msg", "replies", "include",
];

struct Reader<'a> {
    problems: &'a mut Vec<String>,
    at: String,
}

impl Reader<'_> {
    fn problem(&mut self, what: &str) {
        self.problems.push(format!("{}: {what}", self.at));
    }

    /// A list of strings; other items are left out.
    fn strings(&mut self, v: Option<&Value>, key: &str) -> Vec<String> {
        match v {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(items)) => {
                let out: Vec<String> = items
                    .iter()
                    .filter_map(|i| i.as_str().map(String::from))
                    .collect();
                if out.len() != items.len() {
                    self.problem(&format!("`{key}` holds something other than text"));
                }
                out
            }
            Some(_) => {
                self.problem(&format!("`{key}` is not a list"));
                Vec::new()
            }
        }
    }

    /// A list of lists of strings; other items are left out.
    fn lists(&mut self, v: Option<&Value>, key: &str) -> Vec<Vec<String>> {
        match v {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(items)) => {
                let mut out = Vec::new();
                for i in items {
                    if i.is_array() {
                        out.push(self.strings(Some(i), key));
                    } else {
                        self.problem(&format!("`{key}` is not a list of lists"));
                        return out;
                    }
                }
                out
            }
            Some(_) => {
                self.problem(&format!("`{key}` is not a list"));
                Vec::new()
            }
        }
    }
}

impl Dialogue {
    /// Reads a dialogue. Only bad JSON is an error: parts without the
    /// shape the scripts read are left out and listed in `problems`.
    pub fn parse(text: &str) -> Result<Self, serde_json::Error> {
        let v: Value = serde_json::from_str(text)?;
        let mut out = Dialogue::default();
        let Some(obj) = v.as_object() else {
            out.problems.push("the file is not a JSON object".into());
            return Ok(out);
        };
        out.location = obj
            .get("location")
            .and_then(|l| l.as_str())
            .map(String::from);
        let rules = match obj.get("rules") {
            Some(Value::Array(r)) => r.as_slice(),
            Some(_) => {
                out.problems.push("`rules` is not a list".into());
                &[]
            }
            None => &[],
        };
        let mut problems = Vec::new();
        for (i, rule) in rules.iter().enumerate() {
            let mut r = Reader {
                problems: &mut problems,
                at: format!("rule {}", i + 1),
            };
            let Some(o) = rule.as_object() else {
                r.problem("not an object");
                out.rules.push(DialogueRule::default());
                continue;
            };
            for k in o.keys() {
                if !RULE_KEYS.contains(&k.as_str()) {
                    r.problem(&format!("the scripts do not read `{k}`"));
                }
            }
            out.rules.push(DialogueRule {
                comment: o.get("comment").and_then(|c| c.as_str()).map(String::from),
                words: r.strings(o.get("match"), "match"),
                pre: r.lists(o.get("pre"), "pre"),
                post: r.lists(o.get("post"), "post"),
                msg: r.strings(o.get("msg"), "msg"),
                replies: r.lists(o.get("replies"), "replies"),
                include: r.strings(o.get("include"), "include"),
            });
        }
        out.problems.extend(problems);
        Ok(out)
    }
}

impl DialogueRule {
    /// The rule's words, as the editor and indexes show them.
    pub fn words_text(&self) -> String {
        self.words.join(" | ")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_rules() {
        let d = Dialogue::parse(
            r#"{"location": "x", "rules": [
              {"match": ["hi", "yo"], "pre": [["quest", "q", "10"]], "post": [], "msg": ["a"], "replies": [["bye", "Bye.", "0"]]},
              {"match": ["*"], "msg": ["b"], "include": ["other.msg"]}
            ]}"#,
        )
        .unwrap();
        assert_eq!(d.location.as_deref(), Some("x"));
        assert_eq!(d.rules[0].words_text(), "hi | yo");
        assert_eq!(d.rules[0].pre, vec![vec!["quest", "q", "10"]]);
        assert_eq!(d.rules[1].include, vec!["other.msg"]);
        assert!(d.problems.is_empty());
        let odd = Dialogue::parse(
            r#"{"rules": [{"match": "hi", "pre": ["quest", "q", "10"], "post": [["a", 1]]}, {"mtach": ["hi"]}, 3]}"#,
        )
        .unwrap();
        assert_eq!(
            odd.problems,
            vec![
                "rule 1: `match` is not a list",
                "rule 1: `pre` is not a list of lists",
                "rule 1: `post` holds something other than text",
                "rule 2: the scripts do not read `mtach`",
                "rule 3: not an object",
            ]
        );
        assert_eq!(odd.rules.len(), 3);
        assert_eq!(odd.rules[0].post, vec![vec!["a"]]);
        assert!(Dialogue::parse("{").is_err());
    }
}
