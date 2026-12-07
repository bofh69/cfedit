//! Image licences (`name.faceset.LICENSE` beside the images in the arch
//! repository), as CRE (`utils/cre`, `LicenseManager`) reads them: lines of
//! a field name, a space and its value; blank lines are skipped. A field
//! may come more than once (several authors, several comments). The file
//! covers the images of face `name` in that face set, and for walls those
//! of `name_0` … `name_F` too.
//!
//! Every line is kept with its terminator, so serialising gives back the
//! exact input.

use crate::content;
use crate::text::split_lines;

/// A `key value` line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LicenceField {
    pub line: usize,
    pub key: String,
    pub value: String,
}

/// A parsed licence file: its lines.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LicenceFile {
    /// Every line with its terminator.
    pub lines: Vec<String>,
}

impl LicenceFile {
    /// Reads a licence file. Every text is one: lines CRE cannot read are
    /// listed by [`LicenceFile::malformed`].
    pub fn parse(text: &str) -> Self {
        LicenceFile {
            lines: split_lines(text).into_iter().map(String::from).collect(),
        }
    }

    /// The file's text; for an unchanged file, the exact input.
    pub fn to_text(&self) -> String {
        self.lines.concat()
    }

    /// Every `key value` line, in order.
    pub fn fields(&self) -> Vec<LicenceField> {
        self.lines
            .iter()
            .enumerate()
            .filter_map(|(line, raw)| {
                let (key, value) = content(raw).split_once(' ')?;
                Some(LicenceField {
                    line,
                    key: key.to_string(),
                    value: value.to_string(),
                })
            })
            .collect()
    }

    /// Every value of `key`.
    pub fn values(&self, key: &str) -> Vec<String> {
        self.fields()
            .into_iter()
            .filter(|f| f.key == key)
            .map(|f| f.value)
            .collect()
    }

    /// Lines that are neither blank nor `key value`: CRE skips them.
    pub fn malformed(&self) -> Vec<usize> {
        self.lines
            .iter()
            .enumerate()
            .filter(|(_, raw)| {
                let t = content(raw);
                !t.is_empty() && !t.contains(' ')
            })
            .map(|(i, _)| i)
            .collect()
    }
}

/// What a licence file is for: `(dir, name, faceset)` from
/// `dir/name.faceset.LICENSE`.
pub fn licence_target(path: &str) -> Option<(&str, &str, &str)> {
    let (dir, file) = path.rsplit_once('/').unwrap_or(("", path));
    let stem = file.strip_suffix(".LICENSE")?;
    let (name, faceset) = stem.rsplit_once('.')?;
    (!name.is_empty() && !faceset.is_empty()).then_some((dir, name, faceset))
}

/// Whether the licence at `licence` covers the image at `image`: the same
/// folder and face set, and the face's name, or for wall pieces the name
/// without `_0` … `_F`.
pub fn covers(licence: &str, image: &str) -> bool {
    let Some((dir, name, faceset)) = licence_target(licence) else {
        return false;
    };
    let (idir, file) = image.rsplit_once('/').unwrap_or(("", image));
    if idir != dir {
        return false;
    }
    let Some(stem) = file.strip_suffix(".png") else {
        return false;
    };
    let mut parts = stem.rsplitn(3, '.');
    let (Some(frame), Some(set), Some(face)) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    if frame.is_empty() || set != faceset {
        return false;
    }
    face == name
        || face.strip_prefix(name).is_some_and(|rest| {
            let b = rest.as_bytes();
            b.len() == 2 && b[0] == b'_' && matches!(b[1], b'0'..=b'9' | b'A'..=b'F')
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_fields_as_cre_does() {
        let text =
            "comment By D. G.\nlicense cc-by-3.0\nsourcename A\nsourcename B\n\nbroken\nlicense \n";
        let f = LicenceFile::parse(text);
        assert_eq!(f.to_text(), text);
        assert_eq!(f.values("sourcename"), vec!["A", "B"]);
        assert_eq!(f.values("license"), vec!["cc-by-3.0", ""]);
        assert_eq!(f.malformed(), vec![5]);
    }

    #[test]
    fn knows_what_a_licence_covers() {
        let l = "arch/wall/stwall/stwall.base.LICENSE";
        assert_eq!(
            licence_target(l),
            Some(("arch/wall/stwall", "stwall", "base"))
        );
        assert_eq!(licence_target("arch/misc/go/LICENSE"), None);
        assert!(covers(l, "arch/wall/stwall/stwall.base.111.png"));
        assert!(covers(l, "arch/wall/stwall/stwall_F.base.x11.png"));
        assert!(!covers(l, "arch/wall/stwall/stwall_door.base.111.png"));
        assert!(!covers(l, "arch/wall/stwall/stwall.clsc.111.png"));
        assert!(!covers(l, "arch/other/stwall.base.111.png"));
    }
}
