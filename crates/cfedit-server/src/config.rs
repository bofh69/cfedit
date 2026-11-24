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
    /// Git working clones whose checked-out branch cfedit reads.
    #[serde(rename = "repository", default)]
    pub repositories: Vec<RepositoryConfig>,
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
}

fn default_listen() -> String {
    "127.0.0.1:8080".to_string()
}

impl Config {
    pub fn from_toml(text: &str) -> anyhow::Result<Self> {
        let config: Config = toml::from_str(text)?;
        for r in &config.repositories {
            anyhow::ensure!(
                crate::paths::valid_path(&r.mount) && !r.mount.contains('/'),
                "repository {}: mount must be a single path segment",
                r.name
            );
        }
        Ok(config)
    }
}
