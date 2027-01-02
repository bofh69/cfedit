//! `cfsync`: keeps a Crossfire server's files in step with a Crossfire Creator sync
//! profile.
//!
//! It reads the profile's manifest (every file's path, git blob id and
//! size), fetches the blobs it does not have into a content-addressed
//! cache, checks each against its id, and writes the changed files to
//! their destinations (a temporary file beside each, renamed over it).
//! Files it no longer should have are deleted last. It only touches files
//! it wrote itself, listed in its state file: someone else's file at a
//! path is left alone and reported, and a file of its own changed there
//! since is kept as `<file>.local-<time>` first. Then it runs the hooks
//! whose patterns match what changed, and reports to Crossfire Creator.

use serde::{Deserialize, Serialize};
use sha1::Digest as _;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

/// A batch of blobs asked for at once holds this many bytes at most (the
/// server's limit).
const BATCH: u64 = 32 << 20;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Config {
    /// Crossfire Creator's address, e.g. `https://creator.example.org`.
    pub server: String,
    /// An API token of the profile's owner; empty for a single-user Crossfire Creator.
    #[serde(default)]
    pub token: String,
    /// The sync profile's id.
    pub profile: i64,
    /// Where the state file and the cache are kept.
    pub state_dir: PathBuf,
    /// The name the agent reports itself by (default: the host name).
    #[serde(default)]
    pub agent: Option<String>,
    /// Where each tree goes: a path prefix in Crossfire Creator (`maps`, `lib/help`)
    /// to a directory. The longest prefix wins; files under none are not
    /// synced.
    pub destinations: BTreeMap<String, PathBuf>,
    #[serde(default, rename = "hook", skip_serializing_if = "Vec::is_empty")]
    pub hooks: Vec<Hook>,
}

/// A command run after a sync that changed a file matching `paths`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Hook {
    /// Patterns of Crossfire Creator paths: `*` within a directory, `**` across.
    pub paths: Vec<String>,
    /// Run by `sh -c` (`cmd /C` on Windows), with `CFSYNC_CHANGED` (the
    /// changed paths, one per line), `CFSYNC_CHANGED_FILE` (a file of
    /// them) and `CFSYNC_GENERATION` set.
    pub command: String,
}

impl Config {
    /// Crossfire's own layout under `datadir` and `confdir`.
    pub fn crossfire(
        server: &str,
        token: &str,
        profile: i64,
        state_dir: &Path,
        datadir: &Path,
        confdir: &Path,
    ) -> Config {
        let destinations = [
            ("maps", datadir.join("maps")),
            ("arch", datadir.join("arch")),
            ("lib/help", datadir.join("help")),
            ("lib/config", confdir.to_path_buf()),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();
        Config {
            server: server.trim_end_matches('/').to_string(),
            token: token.to_string(),
            profile,
            state_dir: state_dir.to_path_buf(),
            agent: None,
            destinations,
            hooks: Vec::new(),
        }
    }

    pub fn load(path: &Path) -> Result<Config, String> {
        let text = std::fs::read_to_string(path)
            .map_err(|e| format!("reading {}: {e}", path.display()))?;
        toml::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))
    }

    /// Where a Crossfire Creator path goes, or `None` if it is not synced. Errors
    /// for a path that would leave its destination.
    pub fn target(&self, path: &str) -> Result<Option<PathBuf>, String> {
        let Some((prefix, dir)) = self
            .destinations
            .iter()
            .filter(|(p, _)| path == p.as_str() || path.starts_with(&format!("{p}/")))
            .max_by_key(|(p, _)| p.len())
        else {
            return Ok(None);
        };
        let rest = path[prefix.len()..].trim_start_matches('/');
        let rel = Path::new(rest);
        let safe = !rest.is_empty()
            && !rest.contains('\\')
            && !rest.contains(':')
            && rel.components().all(|c| matches!(c, Component::Normal(_)));
        if !safe {
            return Err(format!("{path}: not a safe path"));
        }
        Ok(Some(dir.join(rel)))
    }
}

/// What a sync did.
#[derive(Debug, Default, Clone, Serialize)]
pub struct Report {
    pub generation: i64,
    /// Crossfire Creator paths written or deleted.
    pub changed: Vec<String>,
    /// Files not written as asked, and why.
    pub conflicts: Vec<String>,
    pub errors: Vec<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct State {
    generation: i64,
    /// The files the agent wrote: target path to what it wrote there.
    files: BTreeMap<PathBuf, Managed>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Managed {
    path: String,
    id: String,
}

#[derive(Deserialize)]
struct Manifest {
    generation: i64,
    files: Vec<ManifestEntry>,
}

#[derive(Deserialize)]
struct ManifestEntry {
    path: String,
    id: String,
    size: u64,
}

/// The id git gives a blob of these bytes: SHA-1, or SHA-256 when `long`.
pub fn git_blob_id(bytes: &[u8], long: bool) -> String {
    let header = format!("blob {}\0", bytes.len());
    let digest: Vec<u8> = if long {
        let mut h = sha2::Sha256::new();
        h.update(header.as_bytes());
        h.update(bytes);
        h.finalize().to_vec()
    } else {
        let mut h = sha1::Sha1::new();
        h.update(header.as_bytes());
        h.update(bytes);
        h.finalize().to_vec()
    };
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn valid_id(id: &str) -> bool {
    (id.len() == 40 || id.len() == 64) && id.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Whether `path` matches `pattern`: `*` within a directory, `**` across.
pub fn matches(pattern: &str, path: &str) -> bool {
    fn go(p: &[u8], s: &[u8]) -> bool {
        match p {
            [] => s.is_empty(),
            [b'*', b'*', rest @ ..] => {
                let rest = rest.strip_prefix(b"/").unwrap_or(rest);
                (0..=s.len())
                    .any(|i| (i == 0 || s[i - 1] == b'/' || rest.is_empty()) && go(rest, &s[i..]))
            }
            [b'*', rest @ ..] => (0..=s.len())
                .take_while(|&i| i == 0 || s[i - 1] != b'/')
                .any(|i| go(rest, &s[i..])),
            [c, rest @ ..] => s.first() == Some(c) && go(rest, &s[1..]),
        }
    }
    go(pattern.as_bytes(), path.as_bytes())
}

pub struct Agent {
    pub config: Config,
    client: reqwest::Client,
}

impl Agent {
    pub fn new(config: Config) -> Result<Agent, String> {
        let client = reqwest::Client::builder()
            .user_agent(concat!("cfsync/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Agent { config, client })
    }

    fn url(&self, rest: &str) -> String {
        format!(
            "{}/api/v1/sync/profiles/{}{rest}",
            self.config.server.trim_end_matches('/'),
            self.config.profile
        )
    }

    fn request(&self, method: reqwest::Method, rest: &str) -> reqwest::RequestBuilder {
        let r = self.client.request(method, self.url(rest));
        if self.config.token.is_empty() {
            r
        } else {
            r.bearer_auth(&self.config.token)
        }
    }

    async fn send(&self, r: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
        let res = r
            .send()
            .await
            .map_err(|e| format!("Crossfire Creator: {e}"))?;
        if res.status().is_success() {
            Ok(res)
        } else {
            let status = res.status();
            let body = res.text().await.unwrap_or_default();
            let why = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|j| j["error"].as_str().map(str::to_string))
                .unwrap_or(body);
            Err(format!("Crossfire Creator: {status}: {why}"))
        }
    }

    fn state_path(&self) -> PathBuf {
        self.config.state_dir.join("state.json")
    }

    fn cache(&self, id: &str) -> PathBuf {
        self.config.state_dir.join("cache").join(&id[..2]).join(id)
    }

    fn load_state(&self) -> Result<State, String> {
        match std::fs::read(self.state_path()) {
            Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("the state file: {e}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(State::default()),
            Err(e) => Err(format!("the state file: {e}")),
        }
    }

    fn save_state(&self, s: &State) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?;
        write_atomically(&self.state_path(), &bytes).map_err(|e| format!("the state file: {e}"))
    }

    /// Waits until the profile's generation is past `since` (or a minute
    /// passed), and returns it.
    pub async fn watch(&self, since: i64) -> Result<i64, String> {
        let res = self
            .send(
                self.request(reqwest::Method::GET, &format!("/watch?since={since}"))
                    .timeout(Duration::from_secs(120)),
            )
            .await?;
        let j: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
        j["generation"]
            .as_i64()
            .ok_or_else(|| "Crossfire Creator: no generation".to_string())
    }

    /// Fetches the blobs that are not in the cache.
    async fn fetch(&self, wanted: &[(&str, u64)]) -> Result<(), String> {
        let missing: Vec<(&str, u64)> = {
            let mut seen = HashSet::new();
            wanted
                .iter()
                .filter(|(id, _)| seen.insert(*id) && !self.cache(id).exists())
                .copied()
                .collect()
        };
        let mut batch: Vec<&str> = Vec::new();
        let mut size = 0;
        for (i, (id, s)) in missing.iter().enumerate() {
            batch.push(id);
            size += s;
            let next = missing.get(i + 1).map_or(0, |n| n.1);
            if i + 1 == missing.len() || size + next > BATCH {
                self.fetch_batch(&batch).await?;
                batch.clear();
                size = 0;
            }
        }
        Ok(())
    }

    async fn fetch_batch(&self, ids: &[&str]) -> Result<(), String> {
        let res = self
            .send(
                self.request(reqwest::Method::POST, "/blobs")
                    .json(&serde_json::json!({ "ids": ids }))
                    .timeout(Duration::from_secs(600)),
            )
            .await?;
        let body = res
            .bytes()
            .await
            .map_err(|e| format!("Crossfire Creator: {e}"))?;
        let mut rest = &body[..];
        for _ in ids {
            let nl = rest
                .iter()
                .position(|&b| b == b'\n')
                .ok_or("Crossfire Creator: a short batch of files")?;
            let header =
                std::str::from_utf8(&rest[..nl]).map_err(|_| "Crossfire Creator: a bad batch")?;
            let (id, len) = header
                .split_once(' ')
                .ok_or("Crossfire Creator: a bad batch")?;
            let len: usize = len.parse().map_err(|_| "Crossfire Creator: a bad batch")?;
            let bytes = rest
                .get(nl + 1..nl + 1 + len)
                .ok_or("Crossfire Creator: a short batch of files")?;
            if !valid_id(id) || git_blob_id(bytes, id.len() == 64) != id {
                return Err(format!(
                    "Crossfire Creator: the file {id} does not match its id"
                ));
            }
            write_atomically(&self.cache(id), bytes).map_err(|e| format!("the cache: {e}"))?;
            rest = rest.get(nl + 2 + len..).unwrap_or(&[]);
        }
        Ok(())
    }

    /// One sync: brings the destinations in step with the manifest, runs
    /// the hooks, and reports to Crossfire Creator. Errors that stop it are returned
    /// (and reported if Crossfire Creator can be reached).
    pub async fn sync_once(&self) -> Result<Report, String> {
        match self.sync().await {
            Ok(report) => {
                // A report that does not arrive changes nothing here.
                let _ = self.report(&report).await;
                Ok(report)
            }
            Err(e) => {
                let generation = self.load_state().map(|s| s.generation).unwrap_or(0);
                let _ = self
                    .report(&Report {
                        generation,
                        errors: vec![e.clone()],
                        ..Report::default()
                    })
                    .await;
                Err(e)
            }
        }
    }

    async fn report(&self, r: &Report) -> Result<(), String> {
        let agent = self.config.agent.clone().or_else(|| {
            hostname::get()
                .ok()
                .map(|h| h.to_string_lossy().into_owned())
        });
        self.send(
            self.request(reqwest::Method::PUT, "/status")
                .json(&serde_json::json!({
                    "generation": r.generation,
                    "changed": r.changed.len(),
                    "conflicts": r.conflicts,
                    "errors": r.errors,
                    "agent": agent,
                }))
                .timeout(Duration::from_secs(60)),
        )
        .await
        .map(|_| ())
    }

    async fn sync(&self) -> Result<Report, String> {
        let manifest: Manifest = self
            .send(
                self.request(reqwest::Method::GET, "/manifest")
                    .timeout(Duration::from_secs(120)),
            )
            .await?
            .json()
            .await
            .map_err(|e| format!("Crossfire Creator: {e}"))?;
        let mut state = self.load_state()?;
        let mut report = Report {
            generation: manifest.generation,
            ..Report::default()
        };

        let mut desired: BTreeMap<PathBuf, &ManifestEntry> = BTreeMap::new();
        for f in &manifest.files {
            if !valid_id(&f.id) {
                report.errors.push(format!("{}: a bad id", f.path));
                continue;
            }
            match self.config.target(&f.path) {
                Ok(Some(t)) => {
                    desired.insert(t, f);
                }
                Ok(None) => {}
                Err(e) => report.errors.push(e),
            }
        }

        let to_write: Vec<(&PathBuf, &&ManifestEntry)> = desired
            .iter()
            .filter(|(t, f)| state.files.get(*t).is_none_or(|m| m.id != f.id))
            .collect();
        let wanted: Vec<(&str, u64)> = to_write
            .iter()
            .map(|(_, f)| (f.id.as_str(), f.size))
            .collect();
        self.fetch(&wanted).await?;

        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        for (target, f) in to_write {
            let on_disk = match std::fs::read(target) {
                Ok(b) => Some(git_blob_id(&b, f.id.len() == 64)),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(e) => {
                    report.errors.push(format!("{}: {e}", target.display()));
                    continue;
                }
            };
            let managed = state.files.get(target);
            match (&on_disk, managed) {
                // Already what it should be: it is ours now.
                (Some(id), _) if id == &f.id => {
                    state.files.insert(
                        target.clone(),
                        Managed {
                            path: f.path.clone(),
                            id: f.id.clone(),
                        },
                    );
                    continue;
                }
                (Some(_), None) => {
                    report.conflicts.push(format!(
                        "{}: a file cfsync did not write is there; left alone",
                        target.display()
                    ));
                    continue;
                }
                (Some(id), Some(m)) if id != &m.id => {
                    let kept = with_suffix(target, &format!(".local-{stamp}"));
                    if let Err(e) = std::fs::rename(target, &kept) {
                        report.errors.push(format!("{}: {e}", target.display()));
                        continue;
                    }
                    report.conflicts.push(format!(
                        "{}: changed there; kept as {}",
                        target.display(),
                        kept.display()
                    ));
                }
                _ => {}
            }
            let written =
                std::fs::read(self.cache(&f.id)).and_then(|bytes| write_atomically(target, &bytes));
            match written {
                Ok(()) => {
                    state.files.insert(
                        target.clone(),
                        Managed {
                            path: f.path.clone(),
                            id: f.id.clone(),
                        },
                    );
                    report.changed.push(f.path.clone());
                }
                Err(e) => report.errors.push(format!("{}: {e}", target.display())),
            }
        }

        // Deletes last.
        let gone: Vec<PathBuf> = state
            .files
            .keys()
            .filter(|t| !desired.contains_key(*t))
            .cloned()
            .collect();
        for target in gone {
            let m = state.files.remove(&target).expect("listed");
            match std::fs::read(&target) {
                Ok(b) if git_blob_id(&b, m.id.len() == 64) == m.id => {
                    if let Err(e) = std::fs::remove_file(&target) {
                        report.errors.push(format!("{}: {e}", target.display()));
                        state.files.insert(target, m);
                        continue;
                    }
                    report.changed.push(m.path);
                }
                Ok(_) => report.conflicts.push(format!(
                    "{}: changed there, so not deleted; cfsync no longer manages it",
                    target.display()
                )),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    report.errors.push(format!("{}: {e}", target.display()));
                    state.files.insert(target, m);
                }
            }
        }

        state.generation = manifest.generation;
        self.save_state(&state)?;
        self.prune_cache(&state);
        self.run_hooks(&mut report).await;
        Ok(report)
    }

    /// Drops cached blobs nothing uses that were not written for a month.
    fn prune_cache(&self, state: &State) {
        let used: HashSet<&str> = state.files.values().map(|m| m.id.as_str()).collect();
        let month = Duration::from_secs(30 * 24 * 3600);
        let Ok(dirs) = std::fs::read_dir(self.config.state_dir.join("cache")) else {
            return;
        };
        for entry in dirs
            .flatten()
            .flat_map(|d| std::fs::read_dir(d.path()).into_iter().flatten().flatten())
        {
            let name = entry.file_name().to_string_lossy().into_owned();
            let old = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age > month);
            if old && !used.contains(name.as_str()) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }

    async fn run_hooks(&self, report: &mut Report) {
        if report.changed.is_empty() {
            return;
        }
        let list = self.config.state_dir.join("changed.txt");
        let mut by_hook: HashMap<usize, Vec<&String>> = HashMap::new();
        for (i, h) in self.config.hooks.iter().enumerate() {
            for p in &report.changed {
                if h.paths.iter().any(|pat| matches(pat, p)) {
                    by_hook.entry(i).or_default().push(p);
                }
            }
        }
        let mut errors = Vec::new();
        for (i, h) in self.config.hooks.iter().enumerate() {
            let Some(paths) = by_hook.get(&i) else {
                continue;
            };
            let text: String = paths.iter().map(|p| format!("{p}\n")).collect();
            if let Err(e) = std::fs::write(&list, &text) {
                errors.push(format!("hook {}: {e}", h.command));
                continue;
            }
            let mut cmd = if cfg!(windows) {
                let mut c = tokio::process::Command::new("cmd");
                c.arg("/C");
                c
            } else {
                let mut c = tokio::process::Command::new("sh");
                c.arg("-c");
                c
            };
            let out = cmd
                .arg(&h.command)
                .env("CFSYNC_CHANGED", text.trim_end())
                .env("CFSYNC_CHANGED_FILE", &list)
                .env("CFSYNC_GENERATION", report.generation.to_string())
                .output()
                .await;
            match out {
                Ok(o) if o.status.success() => {}
                Ok(o) => errors.push(format!(
                    "hook {}: {}: {}",
                    h.command,
                    o.status,
                    String::from_utf8_lossy(&o.stderr).trim()
                )),
                Err(e) => errors.push(format!("hook {}: {e}", h.command)),
            }
        }
        report.errors.extend(errors);
    }
}

fn with_suffix(p: &Path, suffix: &str) -> PathBuf {
    let mut s = p.as_os_str().to_os_string();
    s.push(suffix);
    PathBuf::from(s)
}

/// Writes a temporary file beside `path` and renames it over `path` (on
/// Windows too, the rename replaces it).
fn write_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = path.parent().unwrap_or(Path::new("."));
    std::fs::create_dir_all(dir)?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let tmp = dir.join(format!(".{name}.cfsync-tmp"));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patterns() {
        assert!(matches("arch/**", "arch/a/b.arc"));
        assert!(matches("**/*.arc", "arch/a/b.arc"));
        assert!(matches("maps/*", "maps/town"));
        assert!(!matches("maps/*", "maps/scorn/town"));
        assert!(matches("**", "x/y"));
        assert!(!matches("arch/**", "maps/arch/x"));
    }

    #[test]
    fn targets() {
        let c = Config::crossfire(
            "http://x",
            "",
            1,
            Path::new("/s"),
            Path::new("/d"),
            Path::new("/c"),
        );
        assert_eq!(
            c.target("maps/scorn/town").unwrap(),
            Some(PathBuf::from("/d/maps/scorn/town"))
        );
        assert_eq!(
            c.target("lib/config/motd").unwrap(),
            Some(PathBuf::from("/c/motd"))
        );
        assert_eq!(
            c.target("lib/help/who").unwrap(),
            Some(PathBuf::from("/d/help/who"))
        );
        assert_eq!(c.target("lib/other").unwrap(), None);
        assert_eq!(c.target("mapsx/y").unwrap(), None);
        assert!(c.target("maps/../etc/passwd").is_err());
        assert!(c.target("maps/a\\b").is_err());
        assert!(c.target("maps").is_err());
    }

    #[test]
    fn blob_ids_are_gits() {
        // `printf 'hi\n' | git hash-object --stdin`
        assert_eq!(
            git_blob_id(b"hi\n", false),
            "45b983be36b73c0788dc9cbcb76cbb80fc7bb057"
        );
    }
}
