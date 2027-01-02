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
    /// Push after each commit.
    pub push: bool,
    /// The author and committer of Crossfire Creator's commits: only commits by it
    /// are rebased onto the upstream when the branch cannot fast-forward.
    pub identity: Identity,
    /// Serialises updates and commits, and remembers when the last update and remembers when the last one finished.
    update_lock: std::sync::Arc<tokio::sync::Mutex<Option<std::time::Instant>>>,
    fetches: std::sync::Arc<FetchCounters>,
    /// Where the repository appears in the file tree, or empty when it
    /// shows only `dirs`.
    pub mount: String,
    /// The top-level directories shown at their own names (instead of a
    /// mount); empty for a mounted repository, which shows everything.
    pub dirs: Vec<String>,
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
    /// Why the last update failed, until one succeeds.
    last_error: std::sync::Mutex<Option<String>>,
}

/// How a repository's fetches have gone since the server started.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FetchStats {
    pub ok: u64,
    pub failed: u64,
    /// Seconds since the Unix epoch; 0 when none succeeded yet.
    pub last_success: u64,
}

/// Who a commit is by.
#[derive(Debug, Clone)]
pub struct Identity {
    pub name: String,
    pub email: String,
}

impl Default for Identity {
    fn default() -> Self {
        let d = crate::config::GitIdentity::default();
        Identity {
            name: d.name,
            email: d.email,
        }
    }
}

/// What became of a commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Committed {
    /// The commit, as the branch has it (a push may have rebased it).
    pub commit: String,
    /// `None` without push; else whether the push went through, or why not.
    pub pushed: Option<Result<(), String>>,
}

/// A file to commit: its path in the repository, the blob the change
/// was made against, and the new content.
#[derive(Debug, Clone, Copy)]
pub struct FileChange<'a> {
    pub rel: &'a str,
    pub expected: Option<&'a str>,
    /// The new content; `None` deletes the file.
    pub bytes: Option<&'a [u8]>,
}

/// Why nothing was committed.
#[derive(Debug)]
pub enum CommitError {
    /// The file at the branch head is not the one expected.
    Stale,
    /// The working clone has changes to the file that are not committed.
    LocalChanges,
    Git(GitError),
}

impl From<GitError> for CommitError {
    fn from(e: GitError) -> Self {
        CommitError::Git(e)
    }
}

#[derive(Debug)]
pub enum GitError {
    NotFound,
    Failed(String),
}

impl std::fmt::Display for GitError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            GitError::NotFound => f.write_str("not found"),
            GitError::Failed(msg) => f.write_str(msg.trim()),
        }
    }
}

impl From<RepositoryConfig> for Repository {
    fn from(c: RepositoryConfig) -> Self {
        Repository {
            name: c.name,
            arches: c.arches,
            remote: c.remote,
            fetch_interval: c.fetch_interval,
            webhook_secret: c.webhook_secret,
            push: c.push,
            identity: Identity::default(),
            update_lock: Default::default(),
            fetches: Default::default(),
            mount: c.mount.unwrap_or_default(),
            dirs: c.dirs,
            path: c.path,
        }
    }
}

/// Text files under `dir` (any directory, not a repository) that contain
/// any of `words` (fixed strings), relative to it. Dot files are left out.
pub async fn grep_dir(dir: &std::path::Path, words: &[&str]) -> Result<Vec<String>, GitError> {
    let mut cmd = git_command();
    cmd.current_dir(dir)
        .args(["grep", "--no-index", "-l", "-z", "-I", "-F"]);
    for w in words {
        cmd.arg("-e").arg(w);
    }
    cmd.arg("--").arg(".");
    let out = tokio::time::timeout(GIT_TIMEOUT, cmd.output())
        .await
        .map_err(|_| GitError::Failed("git grep timed out".into()))?
        .map_err(|e| GitError::Failed(format!("running git: {e}")))?;
    match out.status.code() {
        Some(0) | Some(1) => {}
        _ => {
            return Err(GitError::Failed(
                String::from_utf8_lossy(&out.stderr).into_owned(),
            ));
        }
    }
    Ok(out
        .stdout
        .split(|b| *b == 0)
        .filter(|s| !s.is_empty())
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .map(|p| p.strip_prefix("./").map(str::to_string).unwrap_or(p))
        .filter(|p| !crate::paths::is_hidden(p))
        .collect())
}

impl Repository {
    /// Where a path relative to the repository appears in Crossfire Creator's tree.
    pub fn full_path(&self, rel: &str) -> String {
        if self.dirs.is_empty() {
            format!("{}/{rel}", self.mount)
        } else {
            rel.to_string()
        }
    }

    /// The path inside the repository of a Crossfire Creator path, if it is one of
    /// this repository's (shown or not).
    pub fn relative<'a>(&self, path: &'a str) -> Option<&'a str> {
        let (top, rest) = path.split_once('/')?;
        if self.dirs.is_empty() {
            (top == self.mount).then_some(rest)
        } else {
            self.dirs.iter().any(|d| d == top).then_some(path)
        }
    }

    /// The repository's name in messages: its mount, or its directories.
    pub fn label(&self) -> String {
        if self.dirs.is_empty() {
            self.mount.clone()
        } else {
            self.dirs.join(", ")
        }
    }

    /// Whether a path relative to the repository is shown to clients: not
    /// a dot file, and inside one of `dirs` if the repository has them.
    pub fn shows(&self, rel: &str) -> bool {
        !crate::paths::is_hidden(rel)
            && (self.dirs.is_empty()
                || rel
                    .split_once('/')
                    .is_some_and(|(top, _)| self.dirs.iter().any(|d| d == top)))
    }

    /// `--` and the shown directories, to limit a git command to them.
    fn pathspec(&self) -> Vec<&str> {
        if self.dirs.is_empty() {
            Vec::new()
        } else {
            std::iter::once("--")
                .chain(self.dirs.iter().map(String::as_str))
                .collect()
        }
    }

    pub fn fetch_stats(&self) -> FetchStats {
        FetchStats {
            ok: self.fetches.ok.load(Ordering::Relaxed),
            failed: self.fetches.failed.load(Ordering::Relaxed),
            last_success: self.fetches.last_success.load(Ordering::Relaxed),
        }
    }

    /// Why the last update (fetch and fast-forward) failed, unless one has
    /// succeeded since.
    pub fn last_update_error(&self) -> Option<String> {
        self.fetches
            .last_error
            .lock()
            .expect("not poisoned")
            .clone()
    }

    /// How many commits on the branch are not on its upstream (as of the
    /// last fetch); `None` without an upstream.
    pub async fn unpushed(&self) -> Result<Option<usize>, GitError> {
        if self
            .git(&["rev-parse", "--verify", "--quiet", "@{upstream}"])
            .await
            .is_err()
        {
            return Ok(None);
        }
        let out = self
            .git(&["rev-list", "--count", "@{upstream}..HEAD"])
            .await?;
        Ok(String::from_utf8_lossy(&out).trim().parse().ok())
    }

    /// Pushes the branch now (after a commit whose push failed), with a
    /// fetch and rebase when the remote moved.
    pub async fn push_now(&self) -> Result<(), String> {
        let _one = self.update_lock.lock().await;
        self.push_branch().await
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
            self.follow_upstream().await?;
            self.head().await
        }
        .await;
        *last = Some(std::time::Instant::now());
        *self.fetches.last_error.lock().expect("not poisoned") =
            result.as_ref().err().map(|e| e.to_string());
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

    /// Moves the branch to its upstream: a fast-forward, or, when the only
    /// commits not pushed yet are Crossfire Creator's own, a rebase of them onto it.
    /// Anyone else's local commits are left alone, and a rebase that
    /// conflicts is undone; both are reported.
    async fn follow_upstream(&self) -> Result<(), GitError> {
        let ff = self
            .git(&["merge", "--ff-only", "--quiet", "@{upstream}"])
            .await;
        if ff.is_ok() {
            return Ok(());
        }
        let ahead = self
            .git(&["log", "--format=%ae%x1f%ce", "@{upstream}..HEAD"])
            .await?;
        let ahead = String::from_utf8_lossy(&ahead);
        let ours = |e: &str| e.eq_ignore_ascii_case(&self.identity.email);
        let all_ours = ahead.lines().all(|l| {
            let (a, c) = l.split_once('\x1f').unwrap_or((l, ""));
            ours(a) && ours(c)
        });
        if ahead.trim().is_empty() || !all_ours {
            return ff.map(|_| ());
        }
        // The rebased commits are committed again, by Crossfire Creator.
        let name = format!("user.name={}", self.identity.name);
        let email = format!("user.email={}", self.identity.email);
        let rebased = self
            .git(&[
                "-c",
                &name,
                "-c",
                &email,
                "-c",
                "commit.gpgsign=false",
                "rebase",
                "--quiet",
                "@{upstream}",
            ])
            .await;
        if let Err(e) = rebased {
            let _ = self.git(&["rebase", "--abort"]).await;
            return Err(GitError::Failed(format!(
                "the branch's unpushed commits do not rebase onto {}: {e}",
                self.remote
            )));
        }
        Ok(())
    }

    /// Commits `bytes` as the file at `rel`, alone: see
    /// [`Repository::commit_files`].
    pub async fn commit_file(
        &self,
        rel: &str,
        expected: Option<&str>,
        bytes: &[u8],
        message: &str,
    ) -> Result<Committed, CommitError> {
        self.commit_files(
            &[FileChange {
                rel,
                expected,
                bytes: Some(bytes),
            }],
            message,
        )
        .await
    }

    /// Commits the files, in one commit and alone: nothing else in the
    /// working clone is staged or committed. Each file's `expected` is its
    /// blob at the branch head the change was made against (`None`: there
    /// is no file); anything else, or uncommitted changes to one of the
    /// files in the clone, refuses the commit and changes nothing. The
    /// commit is by Crossfire Creator's [`Repository::identity`]. With `push`, the
    /// branch is pushed afterwards (see [`Committed::pushed`]).
    pub async fn commit_files(
        &self,
        files: &[FileChange<'_>],
        message: &str,
    ) -> Result<Committed, CommitError> {
        let _guard = self.update_lock.lock().await;
        for f in files {
            if self.blob_id("HEAD", f.rel).await?.as_deref() != f.expected {
                return Err(CommitError::Stale);
            }
        }
        let rels: Vec<&str> = files.iter().map(|f| f.rel).collect();
        let mut args = vec!["status", "--porcelain", "--untracked-files=all", "--"];
        args.extend(&rels);
        if !self.git(&args).await?.is_empty() {
            return Err(CommitError::LocalChanges);
        }
        // Puts the files back as they were, after a failure.
        let undo = async || {
            for f in files {
                if f.expected.is_some() {
                    let _ = self.git(&["checkout", "HEAD", "--", f.rel]).await;
                } else {
                    let _ = self
                        .git(&["rm", "--cached", "--quiet", "--ignore-unmatch", "--", f.rel])
                        .await;
                    let _ = tokio::fs::remove_file(self.path.join(f.rel)).await;
                }
            }
        };
        for f in files {
            let file = self.path.join(f.rel);
            let written = async {
                let Some(bytes) = f.bytes else {
                    return tokio::fs::remove_file(&file).await;
                };
                if let Some(dir) = file.parent() {
                    tokio::fs::create_dir_all(dir).await?;
                }
                tokio::fs::write(&file, bytes).await
            }
            .await;
            if let Err(e) = written {
                undo().await;
                return Err(GitError::Failed(format!("writing {}: {e}", f.rel)).into());
            }
        }
        let name = format!("user.name={}", self.identity.name);
        let email = format!("user.email={}", self.identity.email);
        let done = async {
            let mut add = vec!["add", "--"];
            add.extend(&rels);
            self.git(&add).await?;
            let mut commit = vec![
                "-c",
                &name,
                "-c",
                &email,
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--quiet",
                "--no-edit",
                "-m",
                message,
                "--",
            ];
            commit.extend(&rels);
            self.git(&commit).await
        }
        .await;
        if let Err(e) = done {
            undo().await;
            return Err(e.into());
        }
        let pushed = if self.push {
            Some(self.push_branch().await)
        } else {
            None
        };
        Ok(Committed {
            commit: self.head().await?,
            pushed,
        })
    }

    /// Pushes the branch. When the remote has moved, fetches, rebases the
    /// unpushed commits onto it and tries again, a few times.
    async fn push_branch(&self) -> Result<(), String> {
        let mut last = String::new();
        for _ in 0..3 {
            match self.git(&["push", "--quiet", &self.remote, "HEAD"]).await {
                Ok(_) => return Ok(()),
                Err(e) => last = e.to_string(),
            }
            let caught_up = async {
                self.git(&["fetch", "--quiet", "--", &self.remote]).await?;
                self.follow_upstream().await
            }
            .await;
            if let Err(e) = caught_up {
                return Err(e.to_string());
            }
        }
        Err(last)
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
        let specs: Vec<String> = paths
            .iter()
            .map(|p| format!("{commit}:{}", p.replace('\n', "")))
            .collect();
        self.cat_batch(&specs).await
    }

    /// Reads many blobs by their ids with one `git cat-file --batch`.
    /// Missing ones give `None`.
    pub async fn read_blobs(&self, ids: &[String]) -> Result<Vec<Option<Vec<u8>>>, GitError> {
        let specs: Vec<String> = ids.iter().map(|i| i.replace('\n', "")).collect();
        self.cat_batch(&specs).await
    }

    async fn cat_batch(&self, specs: &[String]) -> Result<Vec<Option<Vec<u8>>>, GitError> {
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
        let input: String = specs.iter().map(|p| format!("{p}\n")).collect();
        // Write from a separate task so a full stdout pipe cannot deadlock us.
        let writer = tokio::spawn(async move {
            let r = stdin.write_all(input.as_bytes()).await;
            drop(stdin);
            r
        });
        let mut out = BufReader::new(child.stdout.take().expect("piped stdout"));
        let mut result = Vec::with_capacity(specs.len());
        let mut header = String::new();
        for _ in specs {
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

    /// All files at `commit`, as paths relative to the repository. Dot files,
    /// files in dot directories and files outside `dirs` are left out.
    pub async fn list_tree(&self, commit: &str) -> Result<Vec<String>, GitError> {
        let mut args = vec!["ls-tree", "-r", "-z", "--name-only", commit];
        args.extend(self.pathspec());
        let out = self.git(&args).await?;
        Ok(out
            .split(|b| *b == 0)
            .filter(|s| !s.is_empty())
            .map(|s| String::from_utf8_lossy(s).into_owned())
            .filter(|p| self.shows(p))
            .collect())
    }

    /// The regular files at `commit` with their blob ids and sizes, as
    /// (path relative to the repository, blob id, size). What is not shown,
    /// symbolic links and submodules are left out.
    pub async fn list_blobs(&self, commit: &str) -> Result<Vec<(String, String, u64)>, GitError> {
        let mut args = vec!["ls-tree", "-r", "-z", "-l", commit];
        args.extend(self.pathspec());
        let out = self.git(&args).await?;
        Ok(out
            .split(|b| *b == 0)
            .filter(|s| !s.is_empty())
            .filter_map(|entry| {
                let entry = String::from_utf8_lossy(entry);
                let (meta, path) = entry.split_once('\t')?;
                let mut f = meta.split_whitespace();
                let (mode, kind, oid, size) = (f.next()?, f.next()?, f.next()?, f.next()?);
                (kind == "blob" && mode.starts_with("100") && self.shows(path))
                    .then(|| Some((path.to_string(), oid.to_string(), size.parse().ok()?)))
                    .flatten()
            })
            .collect())
    }

    /// A blob's bytes, by its id.
    pub async fn blob(&self, oid: &str) -> Result<Vec<u8>, GitError> {
        if !(oid.len() == 40 || oid.len() == 64) || !oid.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(GitError::NotFound);
        }
        self.git(&["cat-file", "blob", oid]).await
    }

    /// Text files at `commit` that contain any of `words` (fixed strings),
    /// as paths relative to the repository. What is not shown is left out.
    pub async fn grep_files(&self, commit: &str, words: &[&str]) -> Result<Vec<String>, GitError> {
        let mut args = vec!["grep", "-l", "-z", "-I", "-F"];
        for w in words {
            args.push("-e");
            args.push(w);
        }
        args.push(commit);
        args.extend(self.pathspec());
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
            .filter(|p| self.shows(p))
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
