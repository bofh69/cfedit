//! The HTTP API under `/api/v1`.
//!
//! This first version is read-only and has no users yet: every file in the
//! configured repositories is readable.

use crate::paths::{valid_commit, valid_path};
use crate::repo::{GitError, Repository};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub struct AppState {
    pub repositories: Vec<Repository>,
}

pub type SharedState = Arc<AppState>;

pub fn router(state: SharedState) -> Router {
    Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/repositories", get(repositories))
        .route("/files", get(files))
        .route("/content/{*path}", get(content))
        .route("/history/{*path}", get(history))
        .route("/map/{*path}", get(map))
        .with_state(state)
}

/// An error response with a JSON body `{"error": "..."}`.
pub struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(serde_json::json!({ "error": self.1 }))).into_response()
    }
}

impl From<GitError> for ApiError {
    fn from(e: GitError) -> Self {
        match e {
            GitError::NotFound => ApiError(StatusCode::NOT_FOUND, "not found".into()),
            GitError::Failed(msg) => {
                tracing::error!("git failed: {msg}");
                ApiError(StatusCode::INTERNAL_SERVER_ERROR, "git failed".into())
            }
        }
    }
}

type ApiResult<T> = Result<T, ApiError>;

fn bad_request(msg: &str) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, msg.into())
}

/// Splits `mount/rest` into the repository and the path inside it.
fn resolve<'a>(state: &'a AppState, path: &'a str) -> ApiResult<(&'a Repository, &'a str)> {
    if !valid_path(path) {
        return Err(bad_request("invalid path"));
    }
    let (mount, rest) = path
        .split_once('/')
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "not found".into()))?;
    let repo = state
        .repositories
        .iter()
        .find(|r| r.mount == mount)
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "no such repository".into()))?;
    Ok((repo, rest))
}

#[derive(Deserialize)]
struct CommitQuery {
    commit: Option<String>,
}

impl CommitQuery {
    fn commit(&self) -> ApiResult<Option<&str>> {
        match self.commit.as_deref() {
            Some(c) if !valid_commit(c) => Err(bad_request("invalid commit")),
            c => Ok(c),
        }
    }
}

#[derive(Serialize)]
struct RepositoryInfo {
    name: String,
    mount: String,
}

async fn repositories(State(state): State<SharedState>) -> Json<Vec<RepositoryInfo>> {
    Json(
        state
            .repositories
            .iter()
            .map(|r| RepositoryInfo {
                name: r.name.clone(),
                mount: r.mount.clone(),
            })
            .collect(),
    )
}

#[derive(Deserialize)]
struct FilesQuery {
    prefix: Option<String>,
    q: Option<String>,
    limit: Option<usize>,
}

#[derive(Serialize)]
struct FileEntry {
    path: String,
    kind: &'static str,
}

#[derive(Serialize)]
struct FileList {
    files: Vec<FileEntry>,
    truncated: bool,
}

/// A guess from the file name; the client checks maps by their content.
fn kind_of(path: &str) -> &'static str {
    match path.rsplit_once('.').map(|(_, e)| e) {
        Some("arc") => "arch",
        Some("png") => "image",
        Some("face" | "anim" | "trs") => "arch_data",
        Some("py") => "script",
        _ => "text",
    }
}

async fn files(
    State(state): State<SharedState>,
    Query(q): Query<FilesQuery>,
) -> ApiResult<Json<FileList>> {
    let limit = q.limit.unwrap_or(5000).min(20000);
    let prefix = q.prefix.unwrap_or_default();
    let needle = q.q.unwrap_or_default().to_lowercase();
    let mut files = Vec::new();
    let mut truncated = false;
    for repo in &state.repositories {
        for rel in repo.list_files().await? {
            let path = format!("{}/{rel}", repo.mount);
            if !path.starts_with(&prefix) || !path.to_lowercase().contains(&needle) {
                continue;
            }
            if files.len() == limit {
                truncated = true;
                break;
            }
            files.push(FileEntry {
                kind: kind_of(&path),
                path,
            });
        }
    }
    Ok(Json(FileList { files, truncated }))
}

async fn content(
    State(state): State<SharedState>,
    Path(path): Path<String>,
    Query(q): Query<CommitQuery>,
) -> ApiResult<Response> {
    let (repo, rel) = resolve(&state, &path)?;
    let bytes = repo.content(rel, q.commit()?).await?;
    let mime = if rel.ends_with(".png") {
        "image/png"
    } else if std::str::from_utf8(&bytes).is_ok() {
        "text/plain; charset=utf-8"
    } else {
        "application/octet-stream"
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response())
}

#[derive(Deserialize)]
struct HistoryQuery {
    limit: Option<usize>,
}

async fn history(
    State(state): State<SharedState>,
    Path(path): Path<String>,
    Query(q): Query<HistoryQuery>,
) -> ApiResult<Response> {
    let (repo, rel) = resolve(&state, &path)?;
    let entries = repo.history(rel, q.limit.unwrap_or(100).min(1000)).await?;
    Ok(Json(entries).into_response())
}

async fn map(
    State(state): State<SharedState>,
    Path(path): Path<String>,
    Query(q): Query<CommitQuery>,
) -> ApiResult<Response> {
    let (repo, rel) = resolve(&state, &path)?;
    let bytes = repo.content(rel, q.commit()?).await?;
    let text = String::from_utf8(bytes)
        .map_err(|_| ApiError(StatusCode::UNPROCESSABLE_ENTITY, "not a text file".into()))?;
    let doc = cf_formats::parse(&text)
        .map_err(|e| ApiError(StatusCode::UNPROCESSABLE_ENTITY, e.to_string()))?;
    let view = doc
        .as_ref()
        .and_then(cf_formats::map_view)
        .ok_or_else(|| ApiError(StatusCode::UNPROCESSABLE_ENTITY, "not a map".into()))?;
    Ok(Json(view).into_response())
}
