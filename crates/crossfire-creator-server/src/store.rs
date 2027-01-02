//! Crossfire Creator's own storage: a SQLite database and a content-addressed blob
//! store (files named by their SHA-256), both under the data directory.

use sha2::{Digest, Sha256};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions};
use std::path::{Path, PathBuf};

/// Begins transactions that write.
pub trait BeginWrite {
    /// A transaction that takes the write lock at once (`BEGIN IMMEDIATE`).
    /// One begun with a read takes it when it first writes, and if another
    /// connection wrote in between, SQLite refuses it at once ("database is
    /// locked") instead of waiting for the lock.
    fn begin_write(
        &self,
    ) -> impl std::future::Future<Output = sqlx::Result<sqlx::Transaction<'static, sqlx::Sqlite>>> + Send;
}

impl BeginWrite for SqlitePool {
    async fn begin_write(&self) -> sqlx::Result<sqlx::Transaction<'static, sqlx::Sqlite>> {
        self.begin_with("BEGIN IMMEDIATE").await
    }
}

#[derive(Debug, Clone)]
pub struct Store {
    pub pool: SqlitePool,
    blobs: PathBuf,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn valid_sha(sha: &str) -> bool {
    sha.len() == 64
        && sha
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

impl Store {
    /// Opens (creating if needed) the database and blob store in `dir` and
    /// applies pending migrations.
    pub async fn open(dir: &Path) -> anyhow::Result<Self> {
        let blobs = dir.join("blobs");
        tokio::fs::create_dir_all(&blobs).await?;
        let options = SqliteConnectOptions::new()
            .filename(dir.join("crossfire-creator.db"))
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(8)
            .connect_with(options)
            .await?;
        sqlx::migrate!("./migrations").run(&pool).await?;
        Ok(Store { pool, blobs })
    }

    fn blob_path(&self, sha: &str) -> PathBuf {
        self.blobs.join(&sha[..2]).join(&sha[2..])
    }

    /// Stores bytes and returns their SHA-256. Storing the same bytes twice
    /// keeps one file.
    pub async fn put_blob(&self, bytes: &[u8]) -> anyhow::Result<String> {
        let sha = sha256_hex(bytes);
        let path = self.blob_path(&sha);
        if tokio::fs::try_exists(&path).await? {
            return Ok(sha);
        }
        let dir = path.parent().expect("blob paths have a parent");
        tokio::fs::create_dir_all(dir).await?;
        // Write then rename, so a crash never leaves a partial blob. Each
        // write has its own temporary name: two saves of the same content
        // at once must not share one.
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let tmp = dir.join(format!(".{}.tmp{}-{n}", &sha[2..], std::process::id()));
        tokio::fs::write(&tmp, bytes).await?;
        if let Err(e) = tokio::fs::rename(&tmp, &path).await {
            let _ = tokio::fs::remove_file(&tmp).await;
            // Another write of the same content got there first: fine.
            if !tokio::fs::try_exists(&path).await? {
                return Err(e.into());
            }
        }
        Ok(sha)
    }

    pub async fn get_blob(&self, sha: &str) -> anyhow::Result<Vec<u8>> {
        anyhow::ensure!(valid_sha(sha), "invalid blob id");
        Ok(tokio::fs::read(self.blob_path(sha)).await?)
    }

    /// Deletes the blobs no copy version or review request refers to any
    /// more, such as those of committed and discarded copies. Blobs (and
    /// unfinished writes) younger than `min_age` stay: a save writes its
    /// blob before the row that refers to it. Returns how many went.
    pub async fn collect_garbage(&self, min_age: std::time::Duration) -> anyhow::Result<usize> {
        let used: std::collections::HashSet<String> = sqlx::query_scalar(
            "SELECT blob_sha256 FROM copy_version
             UNION SELECT blob_sha256 FROM review_request WHERE blob_sha256 IS NOT NULL
             UNION SELECT blob_sha256 FROM request_file WHERE blob_sha256 IS NOT NULL",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .collect();
        let now = std::time::SystemTime::now();
        let mut removed = 0;
        let mut dirs = tokio::fs::read_dir(&self.blobs).await?;
        while let Some(dir) = dirs.next_entry().await? {
            let prefix = dir.file_name().to_string_lossy().into_owned();
            if prefix.len() != 2 || !dir.file_type().await?.is_dir() {
                continue;
            }
            let mut files = tokio::fs::read_dir(dir.path()).await?;
            while let Some(f) = files.next_entry().await? {
                let name = f.file_name().to_string_lossy().into_owned();
                let sha = format!("{prefix}{name}");
                let unfinished = name.starts_with('.');
                if !unfinished && (!valid_sha(&sha) || used.contains(&sha)) {
                    continue;
                }
                let age = f
                    .metadata()
                    .await?
                    .modified()
                    .ok()
                    .and_then(|m| now.duration_since(m).ok())
                    .unwrap_or_default();
                if age >= min_age {
                    tokio::fs::remove_file(f.path()).await?;
                    removed += 1;
                }
            }
        }
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Transactions that read and then write, run side by side, all go
    /// through: each waits for the write lock instead of being refused.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn write_transactions_wait_for_each_other() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).await.unwrap();
        sqlx::query("CREATE TABLE counter (n INTEGER NOT NULL)")
            .execute(&store.pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO counter VALUES (0)")
            .execute(&store.pool)
            .await
            .unwrap();
        let tasks: Vec<_> = (0..16)
            .map(|_| {
                let pool = store.pool.clone();
                tokio::spawn(async move {
                    for _ in 0..10 {
                        let mut tx = pool.begin_write().await?;
                        let n: i64 = sqlx::query_scalar("SELECT n FROM counter")
                            .fetch_one(&mut *tx)
                            .await?;
                        tokio::task::yield_now().await;
                        sqlx::query("UPDATE counter SET n = ?")
                            .bind(n + 1)
                            .execute(&mut *tx)
                            .await?;
                        tx.commit().await?;
                    }
                    Ok::<_, sqlx::Error>(())
                })
            })
            .collect();
        for t in tasks {
            t.await.unwrap().unwrap();
        }
        let n: i64 = sqlx::query_scalar("SELECT n FROM counter")
            .fetch_one(&store.pool)
            .await
            .unwrap();
        assert_eq!(n, 160);
    }

    #[tokio::test]
    async fn blobs_round_trip_and_dedupe() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).await.unwrap();
        let a = store.put_blob(b"hello").await.unwrap();
        let b = store.put_blob(b"hello").await.unwrap();
        assert_eq!(a, b);
        assert_eq!(
            a,
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
        assert_eq!(store.get_blob(&a).await.unwrap(), b"hello");
        assert!(store.get_blob("../etc").await.is_err());
    }

    #[tokio::test]
    async fn unused_blobs_are_collected() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).await.unwrap();
        let kept = store.put_blob(b"kept").await.unwrap();
        let gone = store.put_blob(b"gone").await.unwrap();
        sqlx::query("INSERT INTO copy (owner_id, path) VALUES (1, 'maps/a')")
            .execute(&store.pool)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO copy_version (copy_id, number, blob_sha256, size) VALUES (1, 1, ?, 4)",
        )
        .bind(&kept)
        .execute(&store.pool)
        .await
        .unwrap();
        // Too young to go.
        let n = store
            .collect_garbage(std::time::Duration::from_secs(3600))
            .await
            .unwrap();
        assert_eq!(n, 0);
        let n = store
            .collect_garbage(std::time::Duration::ZERO)
            .await
            .unwrap();
        assert_eq!(n, 1);
        assert!(store.get_blob(&kept).await.is_ok());
        assert!(store.get_blob(&gone).await.is_err());
    }

    #[tokio::test]
    async fn migrations_seed_the_local_user() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).await.unwrap();
        let name: String = sqlx::query_scalar("SELECT name FROM user WHERE id = 1")
            .fetch_one(&store.pool)
            .await
            .unwrap();
        assert_eq!(name, "local");
    }
}
