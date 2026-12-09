//! Read access to git working clones through the `git` command.
//!
//! All arguments come from validated paths and commit ids and are passed
//! as separate arguments, never through a shell.

use crate::config::RepositoryConfig;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::process::Command;

/// The longest a git command may run; a fetch that hangs on the network
/// would otherwise hold the update lock for good.
const GIT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(300);

/// A git command that never waits for a password, reports in English
/// (errors are recognised by their text), treats paths as literal paths
/// (not `:(glob)` or `*` patterns) and is killed if its caller gives up.
fn git_command() -> Command {
    let mut cmd = Command::new("git");
    cmd.env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .kill_on_drop(true);
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    cmd
}

#[derive(Debug, Clone)]
pub struct Repository {
    pub name: String,
    pub arches: bool,
    pub remote: String,
    pub fetch_interval: Option<u64>,
    pub webhook_secret: Option<String>,
    /// Serialises updates and remembers when the last one finished.
    update_lock: std::sync::Arc<tokio::sync::Mutex<Option<std::time::Instant>>>,
    fetches: std::sync::Arc<FetchCounters>,
    pub mount: String,
    pub path: PathBuf,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct HistoryEntry {
    pub commit: String,
    pub author: String,
    pub date: String,
    pub subject: String,
}

/// The branch head before and after an update.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct UpdateResult {
    pub before: String,
    pub after: String,
    /// True when the update was skipped because one ran moments ago.
    pub skipped: bool,
}

#[derive(Debug, Default)]
struct FetchCounters {
    ok: AtomicU64,
    failed: AtomicU64,
    last_success: AtomicU64,
}

/// How a repository's fetches have gone since the server started.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FetchStats {
    pub ok: u64,
    pub failed: u64,
    /// Seconds since the Unix epoch; 0 when none succeeded yet.
    pub last_success: u64,
}

#[derive(Debug)]
pub enum GitError {
    NotFound,
    Failed(String),
}

impl From<RepositoryConfig> for Repository {
    fn from(c: RepositoryConfig) -> Self {
        Repository {
            name: c.name,
            arches: c.arches,
            remote: c.remote,
            fetch_interval: c.fetch_interval,
            webhook_secret: c.webhook_secret,
            update_lock: Default::default(),
            fetches: Default::default(),
            mount: c.mount,
            path: c.path,
        }
    }
}

impl Repository {
    pub fn fetch_stats(&self) -> FetchStats {
        FetchStats {
            ok: self.fetches.ok.load(Ordering::Relaxed),
            failed: self.fetches.failed.load(Ordering::Relaxed),
            last_success: self.fetches.last_success.load(Ordering::Relaxed),
        }
    }

    /// Fetches from the remote and fast-forwards the checked-out branch to
    /// its upstream. Git refuses the fast-forward when local commits or
    /// uncommitted edits are in the way; that is reported as an error and
    /// nothing changes. Requests within `min_gap` of the last update are
    /// skipped.
    pub async fn update(&self, min_gap: std::time::Duration) -> Result<UpdateResult, GitError> {
        let mut last = self.update_lock.lock().await;
        let before = self.head().await?;
        if last.is_some_and(|t| t.elapsed() < min_gap) {
            return Ok(UpdateResult {
                after: before.clone(),
                before,
                skipped: true,
            });
        }
        let result = async {
            self.git(&["fetch", "--quiet", "--", &self.remote]).await?;
            self.git(&["merge", "--ff-only", "--quiet", "@{upstream}"])
                .await?;
            self.head().await
        }
        .await;
        *last = Some(std::time::Instant::now());
        if result.is_ok() {
            self.fetches.ok.fetch_add(1, Ordering::Relaxed);
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_secs());
            self.fetches.last_success.store(now, Ordering::Relaxed);
        } else {
            self.fetches.failed.fetch_add(1, Ordering::Relaxed);
        }
        let after = result?;
        if after != before {
            tracing::info!("{}: updated {before} -> {after}", self.name);
        }
        Ok(UpdateResult {
            before,
            after,
            skipped: false,
        })
    }

    async fn git(&self, args: &[&str]) -> Result<Vec<u8>, GitError> {
        let run = git_command().arg("-C").arg(&self.path).args(args).output();
        let out = tokio::time::timeout(GIT_TIMEOUT, run)
            .await
            .map_err(|_| GitError::Failed(format!("git {} timed out", args.join(" "))))?
            .map_err(|e| GitError::Failed(format!("running git: {e}")))?;
        if out.status.success() {
            Ok(out.stdout)
        } else {
            let err = String::from_utf8_lossy(&out.stderr).to_string();
            if err.contains("does not exist")
                || err.contains("Not a valid object name")
                || err.contains("not a tree object")
                || err.contains("invalid object name")
            {
                Err(GitError::NotFound)
            } else {
                Err(GitError::Failed(err))
            }
        }
    }

    /// All files at the checked-out branch head, as paths relative to the
    /// repository.
    pub async fn list_files(&self) -> Result<Vec<String>, GitError> {
        self.list_tree("HEAD").await
    }

    /// The full id of a commit given by a (possibly abbreviated) hex id.
    pub async fn resolve_commit(&self, commit: &str) -> Result<String, GitError> {
        let spec = format!("{commit}^{{commit}}");
        let out = self.git(&["rev-parse", "--verify", "--quiet", &spec]).await;
        match out {
            Ok(out) => Ok(String::from_utf8_lossy(&out).trim().to_string()),
            Err(GitError::Failed(_)) => Err(GitError::NotFound),
            Err(e) => Err(e),
        }
    }

    /// The blob id of `path` at `commit`, or `None` if it does not exist there.
    pub async fn blob_id(&self, commit: &str, path: &str) -> Result<Option<String>, GitError> {
        let spec = format!("{commit}:{path}");
        match self.git(&["rev-parse", "--verify", "--quiet", &spec]).await {
            Ok(out) => Ok(Some(String::from_utf8_lossy(&out).trim().to_string())),
            Err(GitError::Failed(_) | GitError::NotFound) => Ok(None),
        }
    }

    /// Three-way merges text with `git merge-file`: the changes from `base`
    /// to `theirs` are applied to `ours`. Returns the result and the number
    /// of conflicts (the result then holds conflict markers).
    pub async fn merge_file(
        base: &[u8],
        ours: &[u8],
        theirs: &[u8],
    ) -> Result<(Vec<u8>, usize), GitError> {
        let failed = |e: std::io::Error| GitError::Failed(format!("git merge-file: {e}"));
        let dir = tempfile::tempdir().map_err(failed)?;
        let path = |name: &str| dir.path().join(name);
        for (name, bytes) in [("ours", ours), ("base", base), ("theirs", theirs)] {
            tokio::fs::write(path(name), bytes).await.map_err(failed)?;
        }
        let out = git_command()
            .args([
                "merge-file",
                "-p",
                "-L",
                "your copy",
                "-L",
                "start",
                "-L",
                "git",
            ])
            .arg(path("ours"))
            .arg(path("base"))
            .arg(path("theirs"))
            .output()
            .await
            .map_err(failed)?;
        // The exit code is the number of conflicts; negative means an error.
        match out.status.code() {
            Some(n) if (0..=127).contains(&n) => Ok((out.stdout, n as usize)),
            _ => Err(GitError::Failed(
                String::from_utf8_lossy(&out.stderr).into_owned(),
            )),
        }
    }

    /// `git diff` output between two versions of a file that are not both
    /// in git (such as a copy's saved version against its origin), in the
    /// same form as [`Repository::diff`].
    pub async fn diff_bytes(old: &[u8], new: &[u8]) -> Result<Vec<u8>, GitError> {
        let failed = |e: std::io::Error| GitError::Failed(format!("git diff: {e}"));
        let dir = tempfile::tempdir().map_err(failed)?;
        let (a, b) = (dir.path().join("a"), dir.path().join("b"));
        tokio::fs::write(&a, old).await.map_err(failed)?;
        tokio::fs::write(&b, new).await.map_err(failed)?;
        let out = git_command()
            .args([
                "diff",
                "--no-index",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "-U3",
            ])
            .arg(&a)
            .arg(&b)
            .output()
            .await
            .map_err(failed)?;
        // 1 means the files differ, 0 that they do not.
        match out.status.code() {
            Some(0 | 1) => Ok(out.stdout),
            _ => Err(GitError::Failed(
                String::from_utf8_lossy(&out.stderr).into_owned(),
            )),
        }
    }

    /// The commit id the checked-out branch points at.
    pub async fn head(&self) -> Result<String, GitError> {
        let out = self.git(&["rev-parse", "--verify", "HEAD"]).await?;
        Ok(String::from_utf8_lossy(&out).trim().to_string())
    }

    /// Reads many files at `commit` with one `git cat-file --batch`.
    /// Missing files give `None`.
    pub async fn read_many(
        &self,
        commit: &str,
        paths: &[String],
    ) -> Result<Vec<Option<Vec<u8>>>, GitError> {
        use std::process::Stdio;
        use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

        let failed = |e: std::io::Error| GitError::Failed(format!("git cat-file: {e}"));
        let mut child = git_command()
            .arg("-C")
            .arg(&self.path)
            .args(["cat-file", "--batch"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(failed)?;
        let mut stdin = child.stdin.take().expect("piped stdin");
        let input: String = paths
            .iter()
            .map(|p| format!("{commit}:{}\n", p.replace('\n', "")))
            .collect();
        // Write from a separate task so a full stdout pipe cannot deadlock us.
        let writer = tokio::spawn(async move {
            let r = stdin.write_all(input.as_bytes()).await;
            drop(stdin);
            r
        });
        let mut out = BufReader::new(child.stdout.take().expect("piped stdout"));
        let mut result = Vec::with_capacity(paths.len());
        let mut header = String::new();
        for _ in paths {
            header.clear();
            out.read_line(&mut header).await.map_err(failed)?;
            let mut fields = header.split_whitespace();
            let (_, kind, size) = (fields.next(), fields.next(), fields.next());
            match (kind, size.and_then(|s| s.parse::<usize>().ok())) {
                (Some(_), Some(size)) => {
                    let mut buf = vec![0; size + 1];
                    out.read_exact(&mut buf).await.map_err(failed)?;
                    buf.pop();
                    result.push(Some(buf));
                }
                _ => result.push(None),
            }
        }
        writer
            .await
            .map_err(|e| GitError::Failed(e.to_string()))?
            .map_err(failed)?;
        child.wait().await.map_err(failed)?;
        Ok(result)
    }

    /// All files at `commit`, as paths relative to the repository. Dot files
    /// and files in dot directories are left out.
    pub async fn list_tree(&self, commit: &str) -> Result<Vec<String>, GitError> {
        let out = self
            .git(&["ls-tree", "-r", "-z", "--name-only", commit])
            .await?;
        Ok(out
            .split(|b| *b == 0)
            .filter(|s| !s.is_empty())
            .map(|s| String::from_utf8_lossy(s).into_owned())
            .filter(|p| !crate::paths::is_hidden(p))
            .collect())
    }

    /// Text files at `commit` that contain any of `words` (fixed strings),
    /// as paths relative to the repository. Dot files are left out.
    pub async fn grep_files(&self, commit: &str, words: &[&str]) -> Result<Vec<String>, GitError> {
        let mut args = vec!["grep", "-l", "-z", "-I", "-F"];
        for w in words {
            args.push("-e");
            args.push(w);
        }
        args.push(commit);
        let run = git_command().arg("-C").arg(&self.path).args(&args).output();
        let out = tokio::time::timeout(GIT_TIMEOUT, run)
            .await
            .map_err(|_| GitError::Failed("git grep timed out".into()))?
            .map_err(|e| GitError::Failed(format!("running git: {e}")))?;
        // 1 means nothing matched.
        match out.status.code() {
            Some(0) | Some(1) => {}
            _ => {
                return Err(GitError::Failed(
                    String::from_utf8_lossy(&out.stderr).into_owned(),
                ));
            }
        }
        let prefix = format!("{commit}:");
        Ok(out
            .stdout
            .split(|b| *b == 0)
            .filter(|s| !s.is_empty())
            .map(|s| String::from_utf8_lossy(s).into_owned())
            .map(|p| p.strip_prefix(&prefix).map(str::to_string).unwrap_or(p))
            .filter(|p| !crate::paths::is_hidden(p))
            .collect())
    }

    /// File bytes at `commit` (default: HEAD).
    pub async fn content(&self, path: &str, commit: Option<&str>) -> Result<Vec<u8>, GitError> {
        let spec = format!("{}:{path}", commit.unwrap_or("HEAD"));
        self.git(&["cat-file", "blob", &spec]).await
    }

    /// The text diff of `path` from commit `from` to `to` (both in this
    /// repository; the file may be missing at either), as `git diff`
    /// prints it with three lines of context.
    pub async fn diff(&self, path: &str, from: &str, to: &str) -> Result<Vec<u8>, GitError> {
        self.git(&[
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "-U3",
            from,
            to,
            "--",
            path,
        ])
        .await
    }

    /// Commits that changed `path`, newest first.
    pub async fn history(&self, path: &str, limit: usize) -> Result<Vec<HistoryEntry>, GitError> {
        self.log(&["HEAD"], path, limit).await
    }

    /// The newest commit at or before `commit` that changed `path`.
    pub async fn last_change(
        &self,
        commit: &str,
        path: &str,
    ) -> Result<Option<HistoryEntry>, GitError> {
        Ok(self.log(&[commit], path, 1).await?.into_iter().next())
    }

    /// Commits on the branch after `commit` that changed `path`, newest
    /// first.
    pub async fn changes_since(
        &self,
        commit: &str,
        path: &str,
        limit: usize,
    ) -> Result<Vec<HistoryEntry>, GitError> {
        let range = format!("{commit}..HEAD");
        self.log(&[&range], path, limit).await
    }

    async fn log(
        &self,
        revs: &[&str],
        path: &str,
        limit: usize,
    ) -> Result<Vec<HistoryEntry>, GitError> {
        let limit = format!("-n{limit}");
        let mut args = vec!["log", &limit, "-z", "--format=%H%x1f%an%x1f%aI%x1f%s"];
        args.extend_from_slice(revs);
        args.extend_from_slice(&["--", path]);
        let out = self.git(&args).await?;
        Ok(String::from_utf8_lossy(&out)
            .split('\0')
            .filter_map(|rec| {
                let mut f = rec.trim_start_matches('\n').split('\x1f');
                Some(HistoryEntry {
                    commit: f.next().filter(|c| !c.is_empty())?.to_string(),
                    author: f.next()?.to_string(),
                    date: f.next()?.to_string(),
                    subject: f.next()?.to_string(),
                })
            })
            .collect())
    }
}
