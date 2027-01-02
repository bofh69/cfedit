//! Server configuration, read from a TOML file.

use serde::Deserialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    /// Address to listen on, e.g. `127.0.0.1:8080`.
    #[serde(default = "default_listen")]
    pub listen: String,
    /// Directory with the built web client (`web/dist`). Optional.
    pub web_dir: Option<PathBuf>,
    /// Directory for Crossfire Creator's own data: the database and the blob store.
    #[serde(default = "default_data_dir")]
    pub data_dir: PathBuf,
    /// Git working clones whose checked-out branch Crossfire Creator reads.
    #[serde(rename = "repository", default)]
    pub repositories: Vec<RepositoryConfig>,
    /// Serve metrics in the Prometheus format at `/metrics`.
    #[serde(default = "default_true")]
    pub metrics: bool,
    /// Run without accounts: every request that is not signed in acts as
    /// the built-in administrator. Only for a single person on a trusted
    /// machine, such as `scripts/run-local.sh`.
    #[serde(default)]
    pub single_user: bool,
    /// Mark the session cookie `Secure`, so browsers send it over HTTPS
    /// only. Set it when Crossfire Creator is served over HTTPS (behind a proxy).
    #[serde(default)]
    pub secure_cookies: bool,
    /// The address users open Crossfire Creator at, e.g. `https://creator.example.org`
    /// or `https://example.org/crossfire-creator` behind a proxy that strips the
    /// path, used in the setup link printed for the first administrator,
    /// the sign-in providers' redirect URIs, cookie paths and redirects.
    /// Default: `http://` and the listen address.
    pub public_url: Option<String>,
    /// OpenID Connect providers (and GitHub) users can sign in with.
    #[serde(rename = "oidc", default)]
    pub oidc: Vec<OidcConfig>,
    /// The author and committer of Crossfire Creator's commits.
    #[serde(default)]
    pub git: GitIdentity,
    /// Extra directories the arch impact check reads, such as a game
    /// server's overlay maps: never written, and not served as files.
    #[serde(rename = "scan_source", default)]
    pub scan_sources: Vec<ScanSource>,
    /// The SMTP server notifications are e-mailed through (`[mail]`);
    /// without it, notifications are only shown in the app.
    pub mail: Option<MailConfig>,
}

/// How Crossfire Creator sends e-mail (`[mail]`).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MailConfig {
    /// The SMTP server's host name.
    pub host: String,
    /// Default: 465 with `security = "tls"`, else 587.
    pub port: Option<u16>,
    #[serde(default)]
    pub security: MailSecurity,
    pub username: Option<String>,
    pub password: Option<String>,
    /// An environment variable to read the password from instead.
    pub password_env: Option<String>,
    /// The sender, such as `Crossfire Creator <creator@example.org>`.
    pub from: String,
    /// How long a notification waits, unread, before it is e-mailed
    /// (seconds; default 120), so what was seen in the app is not sent.
    #[serde(default = "default_mail_delay")]
    pub delay: u64,
    /// A PEM file with the one certificate the server must present,
    /// trusted instead of the usual certificate authorities: for a server
    /// with a self-signed certificate, such as Proton Mail Bridge.
    pub certificate: Option<PathBuf>,
    /// `certificate`, read (DER).
    #[serde(skip)]
    pub pinned: Option<Vec<u8>>,
}

/// How the connection to the SMTP server is protected.
#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum MailSecurity {
    /// TLS from the start (usually port 465).
    Tls,
    /// Plain, then STARTTLS, which must succeed (usually port 587).
    #[default]
    Starttls,
    /// No encryption: only for a server on the same machine.
    None,
}

fn default_mail_delay() -> u64 {
    120
}

/// The first certificate in a PEM file, as DER.
fn read_certificate(path: &std::path::Path) -> anyhow::Result<Vec<u8>> {
    use rustls_pki_types::{CertificateDer, pem::PemObject};
    let pem = std::fs::read(path)
        .map_err(|e| anyhow::anyhow!("mail.certificate {}: {e}", path.display()))?;
    let der = CertificateDer::from_pem_slice(&pem).map_err(|e| {
        anyhow::anyhow!(
            "mail.certificate {} holds no PEM certificate: {e}",
            path.display()
        )
    })?;
    Ok(der.to_vec())
}

impl MailConfig {
    pub fn port(&self) -> u16 {
        self.port.unwrap_or(match self.security {
            MailSecurity::Tls => 465,
            _ => 587,
        })
    }
}

/// A directory the arch impact check also looks in (`[[scan_source]]`).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScanSource {
    /// Shown before each file's path, as in `localdir/maps/…`.
    pub name: String,
    pub path: PathBuf,
}

/// A name and e-mail address for git commits (`[git]`).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GitIdentity {
    #[serde(default = "default_git_name")]
    pub name: String,
    #[serde(default = "default_git_email")]
    pub email: String,
}

impl Default for GitIdentity {
    fn default() -> Self {
        GitIdentity {
            name: default_git_name(),
            email: default_git_email(),
        }
    }
}

fn default_git_name() -> String {
    "Crossfire Creator".to_string()
}

fn default_git_email() -> String {
    "crossfire-creator@localhost".to_string()
}

/// One OpenID Connect provider, or GitHub (`[[oidc]]`).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OidcConfig {
    /// Short name used in URLs, e.g. `keycloak`: the redirect URI to
    /// register at the provider is
    /// `<public_url>/api/v1/auth/oidc/<id>/callback`.
    pub id: String,
    /// Shown on the sign-in button, e.g. `Keycloak`.
    pub name: String,
    /// OpenID Connect (the default) or GitHub's plain OAuth 2.0.
    #[serde(default)]
    pub kind: ProviderKind,
    /// The issuer URL; its `/.well-known/openid-configuration` is read.
    /// Needed for OpenID Connect, not allowed for GitHub.
    pub issuer: Option<String>,
    /// GitHub only: the GitHub Enterprise Server address. Default:
    /// `https://github.com`.
    pub url: Option<String>,
    pub client_id: String,
    /// Leave out for a public client (PKCE only). GitHub needs it.
    pub client_secret: Option<String>,
    /// The name of an environment variable holding `client_secret`, so the
    /// secret can live in a file of its own (systemd's `EnvironmentFile`)
    /// instead of the config.
    pub client_secret_env: Option<String>,
    /// Scopes to ask for. For OpenID Connect `openid` is always added and
    /// the default is `openid email profile`; for GitHub the default is
    /// `read:user user:email`.
    pub scopes: Option<Vec<String>>,
    /// What a sign-in with an account that is not linked to a Crossfire Creator user
    /// does.
    #[serde(default)]
    pub first_sign_in: FirstSignIn,
    /// Treat the provider's e-mail addresses as verified even without an
    /// `email_verified` claim (some providers never send one).
    #[serde(default)]
    pub trust_email: bool,
}

/// See [`OidcConfig::kind`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderKind {
    #[default]
    Oidc,
    /// GitHub, or GitHub Enterprise Server: OAuth 2.0 without ID tokens;
    /// who signed in is asked from its API.
    Github,
}

impl OidcConfig {
    /// The issuer accounts are stored under: the configured issuer, or
    /// GitHub's address.
    pub fn issuer(&self) -> &str {
        match self.kind {
            ProviderKind::Oidc => self.issuer.as_deref().unwrap_or(""),
            ProviderKind::Github => self
                .url
                .as_deref()
                .unwrap_or("https://github.com")
                .trim_end_matches('/'),
        }
    }

    /// The scopes to ask for (without the `openid` OIDC adds).
    pub fn scopes(&self) -> Vec<String> {
        match (&self.scopes, self.kind) {
            (Some(s), _) => s.clone(),
            (None, ProviderKind::Oidc) => ["openid", "email", "profile"].map(String::from).to_vec(),
            (None, ProviderKind::Github) => ["read:user", "user:email"].map(String::from).to_vec(),
        }
    }
}

/// See [`OidcConfig::first_sign_in`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FirstSignIn {
    /// Refused: users link the account themselves (from their account
    /// menu, or by finishing an invitation with the provider).
    #[default]
    Link,
    /// Linked to the one enabled user whose git e-mail is the provider's
    /// verified e-mail address; refused when there is none.
    Email,
    /// As `email`, and otherwise a new user is created.
    Create,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RepositoryConfig {
    /// Short name, e.g. `crossfire-maps`.
    pub name: String,
    /// Path to the working clone.
    pub path: PathBuf,
    /// Where the repository appears in Crossfire Creator's file tree, e.g. `maps`.
    /// Leave it out and give `dirs` to show only some directories.
    pub mount: Option<String>,
    /// Instead of `mount`: the repository's top-level directories Crossfire Creator
    /// shows, each at its own name, e.g. `["lib", "doc"]` for
    /// crossfire-server (`lib/config/motd`). The rest of the repository is
    /// neither listed nor served.
    #[serde(default)]
    pub dirs: Vec<String>,
    /// Whether this repository holds the arch definitions and images used
    /// to draw maps (crossfire-arch). At most one repository may set it.
    #[serde(default)]
    pub arches: bool,
    /// Remote to fetch from (default `origin`). The checked-out branch is
    /// fast-forwarded to its upstream after each fetch.
    #[serde(default = "default_remote")]
    pub remote: String,
    /// Fetch every this many seconds. Leave out to fetch only on webhooks
    /// and manual requests.
    pub fetch_interval: Option<u64>,
    /// Shared secret for `POST /api/v1/hooks/git/{name}`. Webhooks are
    /// refused when this is not set.
    pub webhook_secret: Option<String>,
    /// The name of an environment variable holding `webhook_secret`.
    pub webhook_secret_env: Option<String>,
    /// Push the checked-out branch to `remote` after each commit Crossfire Creator
    /// makes. Without it, commits stay in the clone until someone pushes.
    #[serde(default)]
    pub push: bool,
}

fn default_remote() -> String {
    "origin".to_string()
}

fn default_data_dir() -> PathBuf {
    PathBuf::from("data")
}

fn default_listen() -> String {
    "127.0.0.1:8080".to_string()
}

/// Sets `value` from the environment variable `var` names, if any.
fn secret_from_env(
    what: &str,
    value: &mut Option<String>,
    var: &Option<String>,
    env: &dyn Fn(&str) -> Option<String>,
) -> anyhow::Result<()> {
    let Some(var) = var else { return Ok(()) };
    anyhow::ensure!(
        value.is_none(),
        "{what}: set the secret or the variable to read it from (_env), not both"
    );
    let v = env(var).filter(|v| !v.is_empty());
    anyhow::ensure!(
        v.is_some(),
        "{what}: the environment variable {var} is not set"
    );
    *value = v;
    Ok(())
}

impl Config {
    /// Reads a config, taking `*_env` secrets from the process environment.
    pub fn from_toml(text: &str) -> anyhow::Result<Self> {
        Self::from_toml_with_env(text, &|k| std::env::var(k).ok())
    }

    /// As [`Config::from_toml`], with the environment given as `env`.
    pub fn from_toml_with_env(
        text: &str,
        env: &dyn Fn(&str) -> Option<String>,
    ) -> anyhow::Result<Self> {
        let mut config: Config = toml::from_str(text)?;
        for r in &mut config.repositories {
            let what = format!("repository {}", r.name);
            secret_from_env(&what, &mut r.webhook_secret, &r.webhook_secret_env, env)?;
        }
        for p in &mut config.oidc {
            let what = format!("oidc provider {}", p.id);
            secret_from_env(&what, &mut p.client_secret, &p.client_secret_env, env)?;
        }
        if let Some(m) = &mut config.mail {
            secret_from_env("mail", &mut m.password, &m.password_env, env)?;
            anyhow::ensure!(!m.host.trim().is_empty(), "mail.host must not be empty");
            anyhow::ensure!(
                m.from.parse::<lettre::message::Mailbox>().is_ok(),
                "mail.from {:?} is not an e-mail address (such as \"Crossfire Creator <creator@example.org>\")",
                m.from
            );
            anyhow::ensure!(
                m.password.is_none() || m.username.is_some(),
                "mail: a password needs a username"
            );
            if let Some(path) = &m.certificate {
                anyhow::ensure!(
                    m.security != MailSecurity::None,
                    "mail.certificate needs security = \"tls\" or \"starttls\""
                );
                m.pinned = Some(read_certificate(path)?);
            }
        }
        if let Some(u) = &config.public_url {
            let url = url::Url::parse(u)
                .map_err(|e| anyhow::anyhow!("public_url {u:?} is not a URL: {e}"))?;
            anyhow::ensure!(
                matches!(url.scheme(), "http" | "https")
                    && url.query().is_none()
                    && url.fragment().is_none(),
                "public_url must be an http(s) URL without a query or fragment"
            );
        }
        for r in &config.repositories {
            anyhow::ensure!(
                r.fetch_interval.is_none_or(|s| s >= 10),
                "repository {}: fetch_interval must be at least 10 seconds",
                r.name
            );
            anyhow::ensure!(
                r.mount.is_some() != !r.dirs.is_empty(),
                "repository {}: give either mount or dirs",
                r.name
            );
            for top in r.mount.iter().chain(&r.dirs) {
                anyhow::ensure!(
                    crate::paths::valid_path(top)
                        && !top.contains('/')
                        && !crate::paths::is_hidden(top),
                    "repository {}: {top:?} must be a single path segment",
                    r.name
                );
            }
        }
        // Every top-level name belongs to one repository or scan source.
        let mut names = std::collections::HashSet::new();
        for r in &config.repositories {
            for top in r.mount.iter().chain(&r.dirs) {
                anyhow::ensure!(
                    names.insert(top),
                    "repository {}: {top} is already taken by another repository",
                    r.name
                );
            }
        }
        for s in &config.scan_sources {
            anyhow::ensure!(
                crate::paths::valid_path(&s.name) && !s.name.contains('/'),
                "scan_source {:?}: name must be a single path segment",
                s.name
            );
            anyhow::ensure!(
                names.insert(&s.name),
                "scan_source {}: the name is taken (by another source or a mount)",
                s.name
            );
        }
        anyhow::ensure!(
            config.repositories.iter().filter(|r| r.arches).count() <= 1,
            "only one repository can have `arches = true`"
        );
        for (what, v) in [("name", &config.git.name), ("email", &config.git.email)] {
            anyhow::ensure!(
                !v.trim().is_empty() && !v.contains(['<', '>', '\n']),
                "git.{what} must not be empty or hold <, > or a newline"
            );
        }
        let mut ids = std::collections::HashSet::new();
        for p in &config.oidc {
            anyhow::ensure!(
                (1..=32).contains(&p.id.len())
                    && p.id
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
                "oidc provider {:?}: id must be 1 to 32 lowercase letters, digits or '-'",
                p.id
            );
            anyhow::ensure!(ids.insert(&p.id), "oidc provider {}: duplicate id", p.id);
            let http = |u: &str| u.starts_with("https://") || u.starts_with("http://");
            match p.kind {
                ProviderKind::Oidc => {
                    anyhow::ensure!(
                        p.issuer.as_deref().is_some_and(http),
                        "oidc provider {}: issuer must be an http(s) URL",
                        p.id
                    );
                    anyhow::ensure!(
                        p.url.is_none(),
                        "oidc provider {}: url is only for kind = \"github\"; use issuer",
                        p.id
                    );
                }
                ProviderKind::Github => {
                    anyhow::ensure!(
                        p.issuer.is_none(),
                        "oidc provider {}: GitHub has no issuer; use url for GitHub Enterprise",
                        p.id
                    );
                    anyhow::ensure!(
                        p.url.as_deref().is_none_or(http),
                        "oidc provider {}: url must be an http(s) URL",
                        p.id
                    );
                    anyhow::ensure!(
                        p.client_secret.is_some(),
                        "oidc provider {}: GitHub needs client_secret",
                        p.id
                    );
                }
            }
            anyhow::ensure!(
                !p.name.trim().is_empty() && !p.client_id.is_empty(),
                "oidc provider {}: name and client_id are needed",
                p.id
            );
        }
        Ok(config)
    }
}

impl Config {
    /// The address Crossfire Creator is opened at, without a trailing `/`.
    pub fn base_url(&self) -> String {
        let base = self
            .public_url
            .clone()
            .unwrap_or_else(|| format!("http://{}", self.listen));
        base.trim_end_matches('/').to_string()
    }

    /// The path Crossfire Creator is served under (`public_url`'s path), without a
    /// trailing `/`: empty at the root, `/crossfire-creator` behind a proxy at
    /// `https://example.org/crossfire-creator/`.
    pub fn base_path(&self) -> String {
        url::Url::parse(&self.base_url())
            .map(|u| u.path().trim_end_matches('/').to_string())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GH: &str =
        "[[oidc]]\nid = \"github\"\nname = \"GitHub\"\nkind = \"github\"\nclient_id = \"x\"\n";

    fn env(k: &str) -> Option<String> {
        (k == "GH_SECRET").then(|| "from env".to_string())
    }

    #[test]
    fn mail_needs_a_sender_and_reads_its_password_from_the_environment() {
        let mail = |extra: &str| format!("[mail]\nhost = \"smtp.example.org\"\n{extra}");
        let c = Config::from_toml_with_env(
            &mail("from = \"Crossfire Creator <creator@example.org>\"\nusername = \"u\"\npassword_env = \"GH_SECRET\"\n"),
            &env,
        )
        .unwrap();
        let m = c.mail.unwrap();
        assert_eq!(m.password.as_deref(), Some("from env"));
        assert_eq!(m.port(), 587);
        assert_eq!(m.delay, 120);
        assert!(Config::from_toml_with_env(&mail("from = \"not an address\"\n"), &env).is_err());
        assert!(
            Config::from_toml_with_env(&mail("from = \"a@b.c\"\npassword = \"p\"\n"), &env)
                .is_err()
        );
        let tls = Config::from_toml_with_env(&mail("from = \"a@b.c\"\nsecurity = \"tls\"\n"), &env)
            .unwrap();
        assert_eq!(tls.mail.unwrap().port(), 465);

        let cert = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/smtp-bridge.pem"
        );
        let pinned = Config::from_toml_with_env(
            &mail(&format!("from = \"a@b.c\"\ncertificate = {cert:?}\n")),
            &env,
        )
        .unwrap();
        assert!(pinned.mail.unwrap().pinned.is_some_and(|d| d.len() > 500));
        let key = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/smtp-bridge.key"
        );
        for wrong in [
            format!("certificate = {key:?}\n"),
            "certificate = \"/no/such/file.pem\"\n".into(),
            format!("certificate = {cert:?}\nsecurity = \"none\"\n"),
        ] {
            assert!(
                Config::from_toml_with_env(&mail(&format!("from = \"a@b.c\"\n{wrong}")), &env)
                    .is_err(),
                "{wrong}"
            );
        }
    }

    #[test]
    fn scan_sources_have_names_of_their_own() {
        let repo = "[[repository]]\nname = \"m\"\npath = \"/x\"\nmount = \"maps\"\n";
        let source = |name: &str| format!("[[scan_source]]\nname = {name:?}\npath = \"/y\"\n");
        let ok = format!("{repo}{}", source("localdir"));
        let c = Config::from_toml_with_env(&ok, &env).unwrap();
        assert_eq!(c.scan_sources[0].name, "localdir");
        for bad in ["maps", "a/b", ""] {
            let e = Config::from_toml_with_env(&format!("{repo}{}", source(bad)), &env);
            assert!(e.is_err(), "{bad}");
        }
        let twice = format!("{repo}{}{}", source("l"), source("l"));
        assert!(Config::from_toml_with_env(&twice, &env).is_err());
    }

    #[test]
    fn repositories_show_a_mount_or_dirs() {
        let repo = |extra: &str| format!("[[repository]]\nname = \"r\"\npath = \"/x\"\n{extra}");
        let maps = repo("mount = \"maps\"\n");
        let server = Config::from_toml_with_env(
            &format!("{maps}{}", repo("dirs = [\"lib\", \"doc\"]\n")),
            &env,
        )
        .unwrap();
        assert_eq!(server.repositories[1].dirs, ["lib", "doc"]);
        for bad in [
            repo(""),
            repo("mount = \"m\"\ndirs = [\"lib\"]\n"),
            repo("dirs = [\"lib/config\"]\n"),
            repo("dirs = [\".git\"]\n"),
            format!("{maps}{}", repo("dirs = [\"lib\", \"maps\"]\n")),
            format!(
                "{}{}",
                repo("dirs = [\"lib\"]\n"),
                repo("mount = \"lib\"\n")
            ),
        ] {
            assert!(Config::from_toml_with_env(&bad, &env).is_err(), "{bad}");
        }
    }

    #[test]
    fn secrets_from_the_environment() {
        let c =
            Config::from_toml_with_env(&format!("{GH}client_secret_env = \"GH_SECRET\"\n"), &env)
                .unwrap();
        assert_eq!(c.oidc[0].client_secret.as_deref(), Some("from env"));
        let e = Config::from_toml_with_env(&format!("{GH}client_secret_env = \"NOPE\"\n"), &env)
            .unwrap_err();
        assert!(e.to_string().contains("NOPE is not set"), "{e}");
        let both = format!("{GH}client_secret = \"a\"\nclient_secret_env = \"GH_SECRET\"\n");
        assert!(Config::from_toml_with_env(&both, &env).is_err());
        let repo = "[[repository]]\nname = \"m\"\npath = \"/x\"\nmount = \"maps\"\n\
                    webhook_secret_env = \"GH_SECRET\"\n";
        let c = Config::from_toml_with_env(repo, &env).unwrap();
        assert_eq!(
            c.repositories[0].webhook_secret.as_deref(),
            Some("from env")
        );
    }

    #[test]
    fn base_path_from_public_url() {
        let path = |u: &str| {
            Config::from_toml_with_env(&format!("public_url = {u:?}\n"), &env)
                .unwrap()
                .base_path()
        };
        assert_eq!(path("https://example.org"), "");
        assert_eq!(path("https://example.org/"), "");
        assert_eq!(
            path("https://example.org/crossfire-creator"),
            "/crossfire-creator"
        );
        assert_eq!(
            path("https://example.org/crossfire-creator/"),
            "/crossfire-creator"
        );
        assert_eq!(
            Config::from_toml_with_env("", &env).unwrap().base_path(),
            ""
        );
        assert!(Config::from_toml_with_env("public_url = \"example.org\"\n", &env).is_err());
        assert!(Config::from_toml_with_env("public_url = \"https://x/?a\"\n", &env).is_err());
    }
}
