//! Line helpers shared by the line-based formats.

/// Splits text into lines, each keeping its terminator. A final line
/// without a terminator is kept as it is.
pub(crate) fn split_lines(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

/// A line's keyword and the trimmed rest, or `None` for blank lines and
/// `#` comments.
pub(crate) fn keyed(raw: &str) -> Option<(&str, &str)> {
    let t = crate::content(raw).trim();
    if t.is_empty() || t.starts_with('#') {
        return None;
    }
    Some(match t.split_once(char::is_whitespace) {
        Some((k, v)) => (k, v.trim()),
        None => (t, ""),
    })
}
