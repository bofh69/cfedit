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
        let out = self
            .git(&["ls-tree", "-r", "-z", "--name-only", "HEAD"])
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
