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
    /// Directory for cfedit's own data: the database and the blob store.
    #[serde(default = "default_data_dir")]
    pub data_dir: PathBuf,
    /// Git working clones whose checked-out branch cfedit reads.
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
    /// only. Set it when cfedit is served over HTTPS (behind a proxy).
    #[serde(default)]
    pub secure_cookies: bool,
    /// The address users open cfedit at, e.g. `https://cfedit.example.org`,
    /// used in the setup link printed for the first administrator. Default:
    /// `http://` and the listen address.
    pub public_url: Option<String>,
    /// OpenID Connect providers users can sign in with.
    #[serde(rename = "oidc", default)]
    pub oidc: Vec<OidcConfig>,
}

/// One OpenID Connect provider (`[[oidc]]`).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OidcConfig {
    /// Short name used in URLs, e.g. `keycloak`: the redirect URI to
    /// register at the provider is
    /// `<public_url>/api/v1/auth/oidc/<id>/callback`.
    pub id: String,
    /// Shown on the sign-in button, e.g. `Keycloak`.
    pub name: String,
    /// The issuer URL; its `/.well-known/openid-configuration` is read.
    pub issuer: String,
    pub client_id: String,
    /// Leave out for a public client (PKCE only).
    pub client_secret: Option<String>,
    /// Scopes to ask for; `openid` is always added.
    #[serde(default = "default_scopes")]
    pub scopes: Vec<String>,
    /// What a sign-in with an account that is not linked to a cfedit user
    /// does.
    #[serde(default)]
    pub first_sign_in: FirstSignIn,
    /// Treat the provider's e-mail addresses as verified even without an
    /// `email_verified` claim (some providers never send one).
    #[serde(default)]
    pub trust_email: bool,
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

fn default_scopes() -> Vec<String> {
    ["openid", "email", "profile"].map(String::from).to_vec()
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
    /// Where the repository appears in cfedit's file tree, e.g. `maps`.
    pub mount: String,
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

impl Config {
    pub fn from_toml(text: &str) -> anyhow::Result<Self> {
        let config: Config = toml::from_str(text)?;
        for r in &config.repositories {
            anyhow::ensure!(
                r.fetch_interval.is_none_or(|s| s >= 10),
                "repository {}: fetch_interval must be at least 10 seconds",
                r.name
            );
            anyhow::ensure!(
                crate::paths::valid_path(&r.mount) && !r.mount.contains('/'),
                "repository {}: mount must be a single path segment",
                r.name
            );
        }
        anyhow::ensure!(
            config.repositories.iter().filter(|r| r.arches).count() <= 1,
            "only one repository can have `arches = true`"
        );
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
            anyhow::ensure!(
                p.issuer.starts_with("https://") || p.issuer.starts_with("http://"),
                "oidc provider {}: issuer must be an http(s) URL",
                p.id
            );
            anyhow::ensure!(
                !p.name.trim().is_empty() && !p.client_id.is_empty(),
                "oidc provider {}: name and client_id are needed",
                p.id
            );
        }
        Ok(config)
    }
}
