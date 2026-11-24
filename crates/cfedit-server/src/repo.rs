//! Read access to git working clones through the `git` command.
//!
//! All arguments come from validated paths and commit ids and are passed
//! as separate arguments, never through a shell.

use crate::config::RepositoryConfig;
use serde::Serialize;
use std::path::PathBuf;
use tokio::process::Command;

#[derive(Debug, Clone)]
pub struct Repository {
    pub name: String,
    pub arches: bool,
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
            mount: c.mount,
            path: c.path,
        }
    }
}

impl Repository {
    async fn git(&self, args: &[&str]) -> Result<Vec<u8>, GitError> {
        let out = Command::new("git")
            .arg("-C")
            .arg(&self.path)
            .args(args)
            .output()
            .await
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
        let mut child = Command::new("git")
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

    /// All files at `commit`, as paths relative to the repository.
    pub async fn list_tree(&self, commit: &str) -> Result<Vec<String>, GitError> {
        let out = self
            .git(&["ls-tree", "-r", "-z", "--name-only", commit])
            .await?;
        Ok(out
            .split(|b| *b == 0)
            .filter(|s| !s.is_empty())
            .map(|s| String::from_utf8_lossy(s).into_owned())
            .collect())
    }

    /// File bytes at `commit` (default: HEAD).
    pub async fn content(&self, path: &str, commit: Option<&str>) -> Result<Vec<u8>, GitError> {
        let spec = format!("{}:{path}", commit.unwrap_or("HEAD"));
        self.git(&["cat-file", "blob", &spec]).await
    }

    /// Commits that changed `path`, newest first.
    pub async fn history(&self, path: &str, limit: usize) -> Result<Vec<HistoryEntry>, GitError> {
        let limit = format!("-n{limit}");
        let out = self
            .git(&[
                "log",
                &limit,
                "-z",
                "--format=%H%x1f%an%x1f%aI%x1f%s",
                "HEAD",
                "--",
                path,
            ])
            .await?;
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
