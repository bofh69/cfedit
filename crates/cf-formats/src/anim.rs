//! CFAnim scene files (`.animation`, `.anim` under `maps/`), as the
//! server's Animator plugin (`plugins/cfanim`) reads them:
//!
//! ```text
//! [Config]
//! name= A test
//! victimtype= object
//! victim= who
//! animation= Walk
//! [Walk]
//! 0 say Off I go.
//! 1 moveto 3 17
//! ```
//!
//! `[Config]` comes first, with `key= value` settings; then scenes, each a
//! `[Name]` section of lines holding a delay, a command and its parameters.
//! Lines starting with `#` are comments. Every line is kept with its
//! terminator, so serialising gives back the exact input.

use crate::content;
use crate::text::split_lines;

/// The directions the plugin's direction commands take.
const DIRS: [&str; 8] = [
    "north",
    "north_east",
    "east",
    "south_east",
    "south",
    "south_west",
    "west",
    "north_west",
];

/// Whether the plugin knows `command` (its `animationbox`).
pub fn is_command(command: &str) -> bool {
    const NAMED: &[&str] = &[
        "moveto",
        "teleport",
        "say",
        "message",
        "notice",
        "trigger",
        "apply",
        "apply_object",
        "pickup",
        "pickup_object",
        "drop_object",
        "stop",
        "ghosted",
        "invisible",
        "wizard",
    ];
    if NAMED.contains(&command) || DIRS.contains(&command) {
        return true;
    }
    ["turn_", "fire_", "camera_"]
        .iter()
        .any(|p| command.strip_prefix(p).is_some_and(|d| DIRS.contains(&d)))
}

/// A `[…]` section: lines `head` to `end` (exclusive).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Section {
    pub name: String,
    /// The index of the `[Name]` line.
    pub head: usize,
    /// The index after its last line.
    pub end: usize,
}

/// A `key= value` line of `[Config]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Setting {
    pub line: usize,
    pub key: String,
    pub value: String,
}

/// A command line of a scene, as the plugin reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Move {
    pub line: usize,
    /// The delay as written.
    pub time: String,
    /// The delay as the plugin reads it (`atoi`).
    pub delay: i64,
    pub command: String,
    /// Its parameters, or "".
    pub params: String,
}

/// A parsed scene file: its lines.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AnimFile {
    /// Every line with its terminator.
    pub lines: Vec<String>,
}

/// `atoi`: leading blanks, a sign and digits; 0 if none.
fn atoi(s: &str) -> i64 {
    let t = s.trim_start_matches([' ', '\t']);
    let digits = t.strip_prefix(['+', '-']).unwrap_or(t);
    let n = digits.bytes().take_while(u8::is_ascii_digit).count();
    let v: i64 = digits[..n].parse().unwrap_or(0);
    if t.starts_with('-') { -v } else { v }
}

/// A command line the way `parse_animation_block` reads it, or `None` when
/// it skips the line: a comment, an empty line, or one without a space.
pub fn read_move(text: &str) -> Option<(String, i64, String, String)> {
    if text.starts_with('#') {
        return None;
    }
    let t = text.trim_end_matches(' ');
    let (time, rest) = t.split_once(' ')?;
    let rest = rest.trim_start_matches(' ');
    let (command, params) = match rest.split_once(' ') {
        Some((c, p)) => (c, p.trim_start_matches(' ')),
        None => (rest, ""),
    };
    Some((
        time.to_string(),
        atoi(time),
        command.to_string(),
        params.to_string(),
    ))
}

impl AnimFile {
    /// Reads a scene file. Every text is one: what the plugin would not
    /// read is for checks to find.
    pub fn parse(text: &str) -> Self {
        AnimFile {
            lines: split_lines(text).into_iter().map(String::from).collect(),
        }
    }

    /// The file's text; for an unchanged file, the exact input.
    pub fn to_text(&self) -> String {
        self.lines.concat()
    }

    fn text(&self, i: usize) -> &str {
        content(&self.lines[i])
    }

    /// The `[…]` sections in order, `[Config]` included.
    pub fn sections(&self) -> Vec<Section> {
        let mut out: Vec<Section> = Vec::new();
        for i in 0..self.lines.len() {
            let t = self.text(i);
            let Some(rest) = t.strip_prefix('[') else {
                continue;
            };
            if let Some(last) = out.last_mut() {
                last.end = i;
            }
            out.push(Section {
                name: rest.split(']').next().unwrap_or(rest).to_string(),
                head: i,
                end: self.lines.len(),
            });
        }
        out
    }

    /// The `[Config]` section, if it is the first one.
    pub fn config(&self) -> Option<Section> {
        self.sections()
            .into_iter()
            .next()
            .filter(|s| self.text(s.head).starts_with("[Config]"))
    }

    /// The scenes: every section after the first.
    pub fn scenes(&self) -> Vec<Section> {
        self.sections().into_iter().skip(1).collect()
    }

    /// The settings in `[Config]`, in order.
    pub fn settings(&self) -> Vec<Setting> {
        let Some(c) = self.config() else {
            return Vec::new();
        };
        (c.head + 1..c.end)
            .filter_map(|line| {
                let t = self.text(line);
                if t.starts_with('#') {
                    return None;
                }
                let (k, v) = t.split_once('=')?;
                let key = k.trim_end_matches(' ');
                let value = v.trim_matches(' ');
                (!key.is_empty() && !value.is_empty()).then(|| Setting {
                    line,
                    key: key.to_string(),
                    value: value.to_string(),
                })
            })
            .collect()
    }

    /// A setting's value as the plugin reads it (the last one wins).
    pub fn setting(&self, key: &str) -> Option<String> {
        self.settings()
            .into_iter()
            .rfind(|s| s.key == key)
            .map(|s| s.value)
    }

    /// The command lines of a section.
    pub fn moves(&self, s: &Section) -> Vec<Move> {
        (s.head + 1..s.end)
            .filter_map(|line| {
                let (time, delay, command, params) = read_move(self.text(line))?;
                Some(Move {
                    line,
                    time,
                    delay,
                    command,
                    params,
                })
            })
            .collect()
    }

    /// The scene the plugin plays for a name: the first after `[Config]`
    /// whose header starts with it and that has a command it reads.
    pub fn find(&self, name: &str) -> Option<Section> {
        self.scenes().into_iter().find(|s| {
            self.text(s.head)[1..].starts_with(name)
                && self
                    .moves(s)
                    .iter()
                    .any(|m| m.delay >= 0 && is_command(&m.command))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEXT: &str = "[Config]\nname= Dance\nvictim= who\n# c\nanimation= Dance\nanimation = Bow\n[Dance]\n0 say Watch   this!\n# a comment\n1  moveto 2 1\n\n-1 north\nsolo\n[Bow]\n1 say Thank you.";

    #[test]
    fn reads_scenes_as_the_plugin_does() {
        let f = AnimFile::parse(TEXT);
        assert_eq!(f.to_text(), TEXT);
        assert_eq!(f.config().unwrap().end, 6);
        assert_eq!(f.setting("animation").as_deref(), Some("Bow"));
        assert_eq!(f.setting("verbose"), None);
        let scenes = f.scenes();
        assert_eq!(
            scenes.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(),
            vec!["Dance", "Bow"]
        );
        let moves = f.moves(&scenes[0]);
        assert_eq!(
            moves
                .iter()
                .map(|m| (m.delay, m.command.as_str(), m.params.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (0, "say", "Watch   this!"),
                (1, "moveto", "2 1"),
                (-1, "north", "")
            ]
        );
        assert_eq!(f.find("Bo").unwrap().name, "Bow");
        assert_eq!(f.find("Nope"), None);
        assert!(is_command("camera_south_west"));
        assert!(!is_command("spin"));
        let crlf = TEXT.replace('\n', "\r\n");
        assert_eq!(AnimFile::parse(&crlf).to_text(), crlf);
        assert_eq!(
            AnimFile::parse(&crlf).moves(&scenes[1])[0].params,
            "Thank you."
        );
    }
}
