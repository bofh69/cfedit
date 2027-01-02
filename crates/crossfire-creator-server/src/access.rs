//! Access rights: permissions granted on path patterns.
//!
//! A rule is *(pattern, kinds, permissions, allow or deny)* and reaches a user
//! directly, through a group they are in (every user is in `everyone`), or
//! through a role assigned to either. For each permission the most specific
//! matching pattern wins; at equal pattern specificity a rule with kinds
//! beats one without, and then a deny beats an allow; no matching rule
//! means no access. A rule with kinds covers only files of those kinds,
//! which [`rights_kind`] decides from the path alone. Administrators may do everything.

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

/// What a rule can allow or deny on the paths it covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Permission {
    /// See the file, its git history and diffs.
    Read,
    /// Start a private copy of the file, or create a new file at the path.
    Edit,
    /// Open a review request for a copy at the path.
    Submit,
    /// Comment on, approve or reject review requests.
    Review,
    /// Commit straight to git, where review is not required.
    Commit,
    /// Change grants at or below the pattern (delegated administration).
    Grant,
}

impl Permission {
    pub const ALL: [Permission; 6] = [
        Permission::Read,
        Permission::Edit,
        Permission::Submit,
        Permission::Review,
        Permission::Commit,
        Permission::Grant,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Permission::Read => "read",
            Permission::Edit => "edit",
            Permission::Submit => "submit",
            Permission::Review => "review",
            Permission::Commit => "commit",
            Permission::Grant => "grant",
        }
    }

    pub fn parse(s: &str) -> Option<Permission> {
        Permission::ALL.into_iter().find(|p| p.name() == s)
    }
}

/// Parses a space- or comma-separated permission list, in canonical order
/// and without duplicates.
pub fn parse_permissions(s: &str) -> Option<Vec<Permission>> {
    let mut out = Vec::new();
    for word in s.split([' ', ',']).filter(|w| !w.is_empty()) {
        out.push(Permission::parse(word)?);
    }
    out.sort();
    out.dedup();
    (!out.is_empty()).then_some(out)
}

pub fn format_permissions(ps: &[Permission]) -> String {
    ps.iter().map(|p| p.name()).collect::<Vec<_>>().join(" ")
}

/// What a file is, for rights: the kinds of DESIGN.md's content model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileKind {
    Map,
    Arch,
    Face,
    Treasure,
    Dialogue,
    Quest,
    Scene,
    Licence,
    Image,
    Text,
}

impl FileKind {
    pub const ALL: [FileKind; 10] = [
        FileKind::Map,
        FileKind::Arch,
        FileKind::Face,
        FileKind::Treasure,
        FileKind::Dialogue,
        FileKind::Quest,
        FileKind::Scene,
        FileKind::Licence,
        FileKind::Image,
        FileKind::Text,
    ];

    pub fn name(self) -> &'static str {
        match self {
            FileKind::Map => "map",
            FileKind::Arch => "arch",
            FileKind::Face => "face",
            FileKind::Treasure => "treasure",
            FileKind::Dialogue => "dialogue",
            FileKind::Quest => "quest",
            FileKind::Scene => "scene",
            FileKind::Licence => "licence",
            FileKind::Image => "image",
            FileKind::Text => "text",
        }
    }

    pub fn parse(s: &str) -> Option<FileKind> {
        FileKind::ALL.into_iter().find(|k| k.name() == s)
    }
}

/// Parses a space- or comma-separated kind list, in canonical order and
/// without duplicates. Empty means every kind; an unknown name is `None`.
pub fn parse_kinds(s: &str) -> Option<Vec<FileKind>> {
    let mut out = Vec::new();
    for word in s.split([' ', ',']).filter(|w| !w.is_empty()) {
        out.push(FileKind::parse(word)?);
    }
    out.sort();
    out.dedup();
    Some(out)
}

pub fn format_kinds(ks: &[FileKind]) -> String {
    ks.iter().map(|k| k.name()).collect::<Vec<_>>().join(" ")
}

/// Extensions of files under `maps/` that are not maps.
const TEXT_EXTENSIONS: &[&str] = &[
    "py", "pl", "txt", "sql", "reg", "md", "xcf", "pxo", "lua", "sh", "html", "htm", "json", "xml",
    "csv", "yml", "yaml", "cfg", "conf", "ini", "log", "js", "css", "c", "h", "orig", "rej", "bak",
    "svg", "jpg", "jpeg", "gif", "zip", "gz", "tar", "pdf", "doc", "ogg", "wav",
];

/// File names under `maps/` that are not maps though they have no extension.
const TEXT_NAMES: &[&str] = &[
    "README",
    "LICENSE",
    "COPYING",
    "AUTHORS",
    "CHANGES",
    "ChangeLog",
    "NEWS",
    "TODO",
    "Makefile",
];

/// The kind of a file for rights, from its path alone (never its content),
/// so an edit cannot change which grants apply. By extension: `.arc` arch,
/// `.face` face, `.trs` treasure, `.msg` dialogue, `.quests` quest,
/// `.animation` scene, `.LICENSE` licence, `.png` image, and `.anim` a
/// scene, or a face under `arch/`, where animations are kept with faces.
/// A file under `maps/` that has none of these and is not known to be text
/// (`.py`, `.txt`, `README`, ...) is a map, whatever its extension (`.1`,
/// `.tpl`, none). Everything else is text.
pub fn rights_kind(path: &str) -> FileKind {
    let name = path.rsplit('/').next().unwrap_or(path);
    let ext = name
        .rsplit_once('.')
        .filter(|(stem, _)| !stem.is_empty())
        .map(|(_, e)| e);
    if let Some(e) = ext {
        if e == "LICENSE" {
            return FileKind::Licence;
        }
        match e.to_ascii_lowercase().as_str() {
            "arc" => return FileKind::Arch,
            "face" => return FileKind::Face,
            "trs" => return FileKind::Treasure,
            "msg" => return FileKind::Dialogue,
            "quests" => return FileKind::Quest,
            "animation" => return FileKind::Scene,
            "anim" if path.starts_with("arch/") => return FileKind::Face,
            "anim" => return FileKind::Scene,
            "png" => return FileKind::Image,
            _ => {}
        }
    }
    let texty = match ext {
        Some(e) => TEXT_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()),
        None => TEXT_NAMES.contains(&name) || name.starts_with('.'),
    };
    if path.starts_with("maps/") && !texty {
        FileKind::Map
    } else {
        FileKind::Text
    }
}

/// Whether a pattern is well formed: path segments as in
/// [`crate::paths::valid_path`], where `**` must be a whole segment and
/// `*` and `?` match within one segment.
pub fn valid_pattern(pattern: &str) -> bool {
    crate::paths::valid_path(pattern) && pattern.split('/').all(|s| s == "**" || !s.contains("**"))
}

/// Whether `path` matches the glob `pattern`. `**` matches any number of
/// whole segments, including none, so `maps/**` covers `maps` itself.
pub fn matches(pattern: &str, path: &str) -> bool {
    let p: Vec<&str> = pattern.split('/').collect();
    let s: Vec<&str> = path.split('/').collect();
    match_segments(&p, &s)
}

fn match_segments(p: &[&str], s: &[&str]) -> bool {
    match p.split_first() {
        None => s.is_empty(),
        Some((&"**", rest)) => (0..=s.len()).any(|i| match_segments(rest, &s[i..])),
        Some((first, rest)) => match s.split_first() {
            Some((seg, srest)) => {
                match_segment(first.as_bytes(), seg.as_bytes()) && match_segments(rest, srest)
            }
            None => false,
        },
    }
}

fn match_segment(p: &[u8], s: &[u8]) -> bool {
    match p.split_first() {
        None => s.is_empty(),
        Some((b'*', rest)) => (0..=s.len()).any(|i| match_segment(rest, &s[i..])),
        Some((b'?', rest)) => !s.is_empty() && match_segment(rest, &s[1..]),
        Some((c, rest)) => s.first() == Some(c) && match_segment(rest, &s[1..]),
    }
}

/// How specific a pattern is; higher wins. A pattern without wildcards
/// beats any with them; then more literal characters win, then more
/// segments (`maps/*/x` over `maps/**`).
pub fn specificity(pattern: &str) -> (bool, usize, usize) {
    let exact = !pattern.contains(['*', '?']);
    let literal = pattern
        .bytes()
        .filter(|b| !matches!(b, b'*' | b'?' | b'/'))
        .count();
    let segments = pattern.split('/').filter(|s| *s != "**").count();
    (exact, literal, segments)
}

/// The full ranking of a rule: its pattern's specificity, then whether it
/// names kinds (a rule with kinds beats one without at an equal pattern).
fn rank(r: &Rule) -> ((bool, usize, usize), bool) {
    (specificity(&r.pattern), !r.kinds.is_empty())
}

/// Whether every path `inner` matches is also matched by `outer`, for the
/// patterns delegated administrators use: `outer` equal to `inner`, or
/// `outer` of the form `prefix/**` with `inner` inside `prefix`. Patterns
/// this cannot prove contained are refused, which errs on the safe side.
pub fn pattern_within(inner: &str, outer: &str) -> bool {
    if inner == outer {
        return true;
    }
    if outer == "**" {
        return true;
    }
    let Some(prefix) = outer.strip_suffix("/**") else {
        return false;
    };
    if prefix.contains(['*', '?']) {
        return false;
    }
    inner == prefix || inner.starts_with(&format!("{prefix}/"))
}

/// Where a rule comes from, for "why can Bob edit this?".
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Rule {
    /// The grant's id, or for a role's rule the rule's id.
    pub id: i64,
    /// `grant` for a direct grant, `role` for one of a role's rules.
    pub source: &'static str,
    /// The role's name, for role rules.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// `user` or `group`: who the grant or role assignment names.
    pub principal_kind: &'static str,
    pub principal: String,
    pub pattern: String,
    /// The kinds of file the rule covers; empty means every kind.
    pub kinds: Vec<FileKind>,
    pub permissions: Vec<Permission>,
    pub allow: bool,
}

impl Rule {
    /// Whether the rule covers files of this kind.
    fn covers_kind(&self, kind: FileKind) -> bool {
        self.kinds.is_empty() || self.kinds.contains(&kind)
    }
}

/// One permission's outcome on one path.
#[derive(Debug, Clone, Serialize)]
pub struct Decision {
    pub permission: Permission,
    pub allowed: bool,
    /// Set when the user is an administrator, who may do everything.
    pub admin: bool,
    /// What kind the path is for rights.
    pub kind: FileKind,
    /// The rule that decided, if any matched.
    pub rule: Option<Rule>,
}

/// One rule of an API token's scope: what the token allows on the paths
/// `pattern` matches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScopeRule {
    pub pattern: String,
    pub permissions: Vec<Permission>,
}

/// Whether a scope allows `permission` on `path`: some rule matching the
/// path lists it.
pub fn scope_allows(scope: &[ScopeRule], path: &str, permission: Permission) -> bool {
    scope
        .iter()
        .any(|r| r.permissions.contains(&permission) && matches(&r.pattern, path))
}

/// Everything that decides one user's access.
#[derive(Debug, Clone, Default)]
pub struct Access {
    pub admin: bool,
    pub rules: Vec<Rule>,
    /// Set for a request made with an API token: only what the token's
    /// scope also allows is allowed, and never `grant`.
    pub scope: Option<Vec<ScopeRule>>,
}

impl Access {
    /// Administrators may do everything.
    pub fn admin() -> Access {
        Access {
            admin: true,
            rules: Vec::new(),
            scope: None,
        }
    }

    /// Limits this access to what an API token's scope allows.
    pub fn limited_to(mut self, scope: Vec<ScopeRule>) -> Access {
        self.scope = Some(scope);
        self
    }

    fn in_scope(&self, path: &str, permission: Permission) -> bool {
        self.scope
            .as_deref()
            .is_none_or(|s| permission != Permission::Grant && scope_allows(s, path, permission))
    }

    /// The winning rule for a permission on a path of a given kind.
    fn winner(&self, path: &str, kind: FileKind, permission: Permission) -> Option<&Rule> {
        let mut best: Option<&Rule> = None;
        for r in &self.rules {
            if !r.permissions.contains(&permission)
                || !r.covers_kind(kind)
                || !matches(&r.pattern, path)
            {
                continue;
            }
            best = match best {
                None => Some(r),
                Some(b) => {
                    let (rr, rb) = (rank(r), rank(b));
                    if rr > rb || (rr == rb && !r.allow && b.allow) {
                        Some(r)
                    } else {
                        Some(b)
                    }
                }
            };
        }
        best
    }

    pub fn decide(&self, path: &str, permission: Permission) -> Decision {
        let kind = rights_kind(path);
        let best = self.winner(path, kind, permission);
        Decision {
            permission,
            allowed: (self.admin || best.is_some_and(|r| r.allow))
                && self.in_scope(path, permission),
            admin: self.admin,
            kind,
            rule: best.cloned(),
        }
    }

    pub fn can(&self, path: &str, permission: Permission) -> bool {
        if self.admin {
            return self.in_scope(path, permission);
        }
        self.decide(path, permission).allowed
    }

    /// The permissions the user has on a path.
    pub fn permissions(&self, path: &str) -> Vec<Permission> {
        Permission::ALL
            .into_iter()
            .filter(|p| self.can(path, *p))
            .collect()
    }

    /// Whether the user may change grants on `pattern` for every kind.
    pub fn may_grant_on(&self, pattern: &str) -> bool {
        self.may_grant_kinds(pattern, &[])
    }

    /// Whether the user may change grants on `pattern` for `kinds` (empty:
    /// every kind): an administrator, or someone allowed `grant` by a rule
    /// whose pattern contains it and whose kinds, if it has any, include
    /// all of `kinds` (so a grant for every kind needs a rule without
    /// kinds), and not denied `grant` on the pattern's fixed part for those
    /// kinds.
    pub fn may_grant_kinds(&self, pattern: &str, kinds: &[FileKind]) -> bool {
        if self.scope.is_some() {
            return false;
        }
        if self.admin {
            return true;
        }
        let fixed: Vec<&str> = pattern
            .split('/')
            .take_while(|s| !s.contains(['*', '?']))
            .collect();
        let fixed = fixed.join("/");
        let covered = self.rules.iter().any(|r| {
            r.allow
                && r.permissions.contains(&Permission::Grant)
                && pattern_within(pattern, &r.pattern)
                && (r.kinds.is_empty()
                    || (!kinds.is_empty() && kinds.iter().all(|k| r.kinds.contains(k))))
        });
        let each: &[FileKind] = if kinds.is_empty() {
            &FileKind::ALL
        } else {
            kinds
        };
        covered
            && (fixed.is_empty()
                || each.iter().all(|k| {
                    self.winner(&fixed, *k, Permission::Grant)
                        .is_some_and(|r| r.allow)
                }))
    }

    /// Whether the user can grant anywhere (to show the grants screen).
    pub fn grants_anything(&self) -> bool {
        self.scope.is_none()
            && (self.admin
                || self
                    .rules
                    .iter()
                    .any(|r| r.allow && r.permissions.contains(&Permission::Grant)))
    }
}

#[derive(sqlx::FromRow)]
struct RuleRow {
    id: i64,
    source: String,
    role: Option<String>,
    principal_kind: String,
    principal: String,
    pattern: String,
    kinds: String,
    permissions: String,
    effect: String,
}

/// Loads the rules that reach a user: their own grants, their groups'
/// (including `everyone`), and the rules of roles assigned to either.
pub async fn load(pool: &SqlitePool, user_id: i64, admin: bool) -> sqlx::Result<Access> {
    // `my_groups`: the groups the user is in, `everyone` (id 1) always.
    let sql = "WITH my_groups (id) AS ( \
           SELECT group_id FROM group_member WHERE user_id = ?1 UNION SELECT 1) \
         SELECT g.id, 'grant' AS source, NULL AS role, \
           CASE WHEN g.user_id IS NULL THEN 'group' ELSE 'user' END AS principal_kind, \
           COALESCE(u.name, gr.name) AS principal, g.pattern, g.kinds, g.permissions, g.effect \
         FROM access_grant g \
         LEFT JOIN user u ON u.id = g.user_id \
         LEFT JOIN user_group gr ON gr.id = g.group_id \
         WHERE g.user_id = ?1 OR g.group_id IN (SELECT id FROM my_groups) \
         UNION ALL \
         SELECT rr.id, 'role', r.name, \
           CASE WHEN a.user_id IS NULL THEN 'group' ELSE 'user' END, \
           COALESCE(u.name, gr.name), rr.pattern, rr.kinds, rr.permissions, rr.effect \
         FROM role_assignment a \
         JOIN role r ON r.id = a.role_id \
         JOIN role_rule rr ON rr.role_id = r.id \
         LEFT JOIN user u ON u.id = a.user_id \
         LEFT JOIN user_group gr ON gr.id = a.group_id \
         WHERE a.user_id = ?1 OR a.group_id IN (SELECT id FROM my_groups)";
    let rows: Vec<RuleRow> = sqlx::query_as(sql).bind(user_id).fetch_all(pool).await?;
    let rules = rows
        .into_iter()
        .filter_map(|r| {
            Some(Rule {
                id: r.id,
                source: if r.source == "role" { "role" } else { "grant" },
                role: r.role,
                principal_kind: if r.principal_kind == "user" {
                    "user"
                } else {
                    "group"
                },
                principal: r.principal,
                pattern: r.pattern,
                kinds: parse_kinds(&r.kinds)?,
                // A rule that no longer parses (edited by hand) is ignored.
                permissions: parse_permissions(&r.permissions)?,
                allow: r.effect == "allow",
            })
        })
        .collect();
    Ok(Access {
        admin,
        rules,
        scope: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(pattern: &str, perms: &str, allow: bool) -> Rule {
        Rule {
            id: 0,
            source: "grant",
            role: None,
            principal_kind: "group",
            principal: "everyone".into(),
            pattern: pattern.into(),
            kinds: Vec::new(),
            permissions: parse_permissions(perms).unwrap(),
            allow,
        }
    }

    fn kind_rule(pattern: &str, kinds: &str, perms: &str, allow: bool) -> Rule {
        Rule {
            kinds: parse_kinds(kinds).unwrap(),
            ..rule(pattern, perms, allow)
        }
    }

    fn access(rules: Vec<Rule>) -> Access {
        Access {
            admin: false,
            rules,
            scope: None,
        }
    }

    #[test]
    fn rights_kinds_come_from_the_path() {
        use FileKind::*;
        let cases = [
            ("maps/scorn/kar/basement", Map),
            ("maps/world/world_105_115", Map),
            ("maps/foo.1", Map),
            ("maps/Scorn/shop.B3", Map),
            ("maps/foo.tpl", Map),
            ("maps/foo.shoppe", Map),
            ("maps/x/script.py", Text),
            ("maps/x/script.PL", Text),
            ("maps/x/notes.txt", Text),
            ("maps/x/README", Text),
            ("maps/x/.gitignore", Text),
            ("maps/regions.reg", Text),
            ("maps/x/art.xcf", Text),
            ("maps/x/art.pxo", Text),
            ("maps/x/npc.msg", Dialogue),
            ("maps/x/x.quests", Quest),
            ("maps/x/intro.animation", Scene),
            ("maps/x/intro.anim", Scene),
            ("arch/x/y.arc", Arch),
            ("arch/x/y.face", Face),
            ("arch/x/y.anim", Face),
            ("arch/x/treasures.trs", Treasure),
            ("arch/x/y.base.111.png", Image),
            ("arch/x/y.base.LICENSE", Licence),
            ("arch/x/y.base.png", Image),
            ("lib/config/motd", Text),
            ("lib/help/x", Text),
            ("arch/README", Text),
            ("lib/x/y.msg", Dialogue),
        ];
        for (path, kind) in cases {
            assert_eq!(rights_kind(path), kind, "{path}");
        }
    }

    #[test]
    fn kind_lists_parse_in_canonical_order() {
        assert_eq!(parse_kinds(""), Some(vec![]));
        assert_eq!(
            parse_kinds("text, map map"),
            Some(vec![FileKind::Map, FileKind::Text])
        );
        assert_eq!(parse_kinds("map nonsense"), None);
        assert_eq!(format_kinds(&[FileKind::Map, FileKind::Text]), "map text");
    }

    #[test]
    fn a_rule_with_kinds_covers_only_those_kinds() {
        let a = access(vec![
            rule("maps/**", "read edit", true),
            kind_rule("maps/**", "dialogue", "edit", false),
        ]);
        // Equal patterns: the rule with kinds wins over the one without.
        assert!(!a.can("maps/x/npc.msg", Permission::Edit));
        assert!(a.can("maps/x/town", Permission::Edit));
        assert!(a.can("maps/x/npc.msg", Permission::Read));
        let d = a.decide("maps/x/npc.msg", Permission::Edit);
        assert_eq!(d.kind, FileKind::Dialogue);
        assert_eq!(d.rule.unwrap().kinds, vec![FileKind::Dialogue]);
        // The kind rule wins whatever order the rules come in.
        let b = access(vec![
            kind_rule("maps/**", "dialogue", "edit", false),
            rule("maps/**", "read edit", true),
        ]);
        assert!(!b.can("maps/x/npc.msg", Permission::Edit));
        // An allow with kinds beats a deny without, at an equal pattern.
        let c = access(vec![
            rule("maps/**", "edit", false),
            kind_rule("maps/**", "map", "edit", true),
        ]);
        assert!(c.can("maps/x/town", Permission::Edit));
        assert!(!c.can("maps/x/npc.msg", Permission::Edit));
        // A rule with kinds does not cover other kinds at all.
        let d = access(vec![kind_rule("**", "image", "read", true)]);
        assert!(d.can("arch/x/y.png", Permission::Read));
        assert!(!d.can("arch/x/y.arc", Permission::Read));
    }

    #[test]
    fn the_pattern_decides_before_kinds() {
        let a = access(vec![
            rule("maps/scorn/**", "edit", true),
            kind_rule("maps/**", "map", "edit", false),
        ]);
        assert!(a.can("maps/scorn/town", Permission::Edit));
        assert!(!a.can("maps/world/town", Permission::Edit));
    }

    #[test]
    fn delegated_grants_with_kinds_stay_inside_the_kinds() {
        let all = access(vec![rule("maps/**", "grant", true)]);
        assert!(all.may_grant_kinds("maps/x/**", &[]));
        assert!(all.may_grant_kinds("maps/x/**", &[FileKind::Dialogue, FileKind::Map]));
        let some = access(vec![kind_rule("maps/**", "dialogue quest", "grant", true)]);
        assert!(some.may_grant_kinds("maps/x/**", &[FileKind::Dialogue]));
        assert!(some.may_grant_kinds("maps/x/**", &[FileKind::Dialogue, FileKind::Quest]));
        assert!(!some.may_grant_kinds("maps/x/**", &[FileKind::Dialogue, FileKind::Map]));
        assert!(!some.may_grant_kinds("maps/x/**", &[]));
        assert!(!some.may_grant_on("maps/x/**"));
        assert!(!some.may_grant_kinds("arch/**", &[FileKind::Dialogue]));
        // A deny of grant for a kind blocks it on the fixed part.
        let denied = access(vec![
            rule("maps/**", "grant", true),
            kind_rule("maps/secret/**", "dialogue", "grant", false),
        ]);
        assert!(denied.may_grant_kinds("maps/secret/**", &[FileKind::Map]));
        assert!(!denied.may_grant_kinds("maps/secret/**", &[FileKind::Dialogue]));
        assert!(!denied.may_grant_on("maps/secret/**"));
        assert!(denied.may_grant_kinds("maps/x/**", &[FileKind::Dialogue]));
    }

    #[test]
    fn globs() {
        assert!(matches("maps/**", "maps/scorn/town"));
        assert!(matches("maps/**", "maps"));
        assert!(!matches("maps/**", "mapsx/a"));
        assert!(matches("lib/config/*", "lib/config/motd"));
        assert!(!matches("lib/config/*", "lib/config/a/b"));
        assert!(matches("maps/*/town", "maps/scorn/town"));
        assert!(matches("maps/**/town", "maps/town"));
        assert!(matches("maps/**/town", "maps/a/b/town"));
        assert!(matches("arch/**/*.arc", "arch/light/lantern2.arc"));
        assert!(!matches("arch/**/*.arc", "arch/light/lantern2.png"));
        assert!(matches("lib/config/mot?", "lib/config/motd"));
        assert!(matches("**", "anything/at/all"));
        assert!(!matches("lib/config/motd", "lib/config/motd2"));
    }

    #[test]
    fn patterns() {
        assert!(valid_pattern("maps/**"));
        assert!(valid_pattern("**"));
        assert!(valid_pattern("lib/config/*"));
        assert!(!valid_pattern("maps/a**"));
        assert!(!valid_pattern("maps/../x"));
        assert!(!valid_pattern("/maps"));
    }

    #[test]
    fn most_specific_wins_and_deny_breaks_ties() {
        let access = Access {
            admin: false,
            rules: vec![
                rule("lib/**", "read", true),
                rule("lib/config/*", "read edit", true),
                rule("lib/config/dm_file", "read edit", false),
                rule("maps/**", "read", true),
                rule("maps/**", "read", false),
            ],
            scope: None,
        };
        assert!(access.can("lib/help/x", Permission::Read));
        assert!(!access.can("lib/help/x", Permission::Edit));
        assert!(access.can("lib/config/motd", Permission::Edit));
        assert!(!access.can("lib/config/dm_file", Permission::Read));
        // Equal patterns: the deny wins.
        assert!(!access.can("maps/x", Permission::Read));
        // Nothing matches: no access.
        assert!(!access.can("arch/x.arc", Permission::Read));
        let d = access.decide("lib/config/dm_file", Permission::Read);
        assert_eq!(d.rule.unwrap().pattern, "lib/config/dm_file");
        assert!(Access::admin().can("lib/config/dm_file", Permission::Edit));
    }

    #[test]
    fn delegated_grants_stay_inside_their_pattern() {
        assert!(pattern_within("maps/scorn/**", "maps/**"));
        assert!(pattern_within("maps/scorn/town", "maps/scorn/**"));
        assert!(pattern_within("maps/scorn", "maps/scorn/**"));
        assert!(!pattern_within("maps/**", "maps/scorn/**"));
        assert!(!pattern_within("mapsx/a", "maps/**"));
        assert!(!pattern_within("arch/**", "maps/*"));
        let access = Access {
            admin: false,
            rules: vec![
                rule("maps/**", "grant", true),
                rule("maps/secret/**", "grant", false),
            ],
            scope: None,
        };
        assert!(access.may_grant_on("maps/scorn/**"));
        assert!(!access.may_grant_on("maps/secret/x"));
        assert!(!access.may_grant_on("arch/**"));
        assert!(!access.may_grant_on("**"));
    }

    #[test]
    fn a_token_scope_limits_access() {
        let scope = vec![ScopeRule {
            pattern: "maps/scorn/**".into(),
            permissions: vec![Permission::Read, Permission::Edit],
        }];
        let access = Access {
            admin: false,
            rules: vec![rule("maps/**", "read edit grant", true)],
            scope: None,
        }
        .limited_to(scope.clone());
        assert!(access.can("maps/scorn/town", Permission::Read));
        assert!(access.can("maps/scorn/town", Permission::Edit));
        // Outside the scope, or a permission it does not list.
        assert!(!access.can("maps/world/a", Permission::Read));
        assert!(!access.can("maps/scorn/town", Permission::Submit));
        // Never grant, even when listed.
        assert!(!access.may_grant_on("maps/scorn/**"));
        assert!(!access.grants_anything());
        assert!(!access.decide("maps/world/a", Permission::Read).allowed);
        // An administrator's token is limited too.
        let admin = Access::admin().limited_to(scope);
        assert!(admin.can("maps/scorn/x", Permission::Edit));
        assert!(!admin.can("arch/x.arc", Permission::Read));
        assert!(!admin.may_grant_on("maps/scorn/**"));
        // The scope cannot add what the user lacks.
        let none = Access::default().limited_to(vec![ScopeRule {
            pattern: "**".into(),
            permissions: vec![Permission::Read],
        }]);
        assert!(!none.can("maps/a", Permission::Read));
    }
}
