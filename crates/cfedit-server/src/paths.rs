//! Validation of user-supplied paths and commit ids.

/// A relative path with plain segments: no `..`, `.`, empty segments,
/// backslashes, control characters, or leading `/`.
pub fn valid_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 1024
        && !path.chars().any(|c| c == '\\' || c.is_control())
        && path
            .split('/')
            .all(|s| !s.is_empty() && s != "." && s != "..")
}

/// Whether any part of the path starts with a dot (`.gitignore`,
/// `.github/…`). Such files are never listed or served to clients.
pub fn is_hidden(path: &str) -> bool {
    path.split('/').any(|s| s.starts_with('.'))
}

/// A full or abbreviated hex commit id.
pub fn valid_commit(commit: &str) -> bool {
    (7..=64).contains(&commit.len()) && commit.chars().all(|c| c.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths() {
        assert!(valid_path("maps/scorn/town"));
        for bad in [
            "",
            "/etc/passwd",
            "a/../b",
            "a//b",
            "./a",
            "a\\b",
            "a\nb",
            "a/",
        ] {
            assert!(!valid_path(bad), "{bad:?}");
        }
    }

    #[test]
    fn hidden() {
        assert!(is_hidden(".gitignore"));
        assert!(is_hidden("maps/.emergency"));
        assert!(is_hidden(".github/workflows/ci.yml"));
        assert!(!is_hidden("maps/scorn/town"));
        assert!(!is_hidden("arch/floor/grass.base.111.png"));
    }

    #[test]
    fn commits() {
        assert!(valid_commit("f381f16cc"));
        assert!(!valid_commit("HEAD"));
        assert!(!valid_commit("abc"));
        assert!(!valid_commit("f381f16cc;rm"));
    }
}
