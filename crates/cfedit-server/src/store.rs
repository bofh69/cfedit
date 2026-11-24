//! cfedit's own storage: a SQLite database and a content-addressed blob
//! store (files named by their SHA-256), both under the data directory.

use sha2::{Digest, Sha256};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions};
use std::path::{Path, PathBuf};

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
            .filename(dir.join("cfedit.db"))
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
        // Write then rename, so a crash never leaves a partial blob.
        let tmp = dir.join(format!(".{}.tmp{}", &sha[2..], std::process::id()));
        tokio::fs::write(&tmp, bytes).await?;
        tokio::fs::rename(&tmp, &path).await?;
        Ok(sha)
    }

    pub async fn get_blob(&self, sha: &str) -> anyhow::Result<Vec<u8>> {
        anyhow::ensure!(valid_sha(sha), "invalid blob id");
        Ok(tokio::fs::read(self.blob_path(sha)).await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
