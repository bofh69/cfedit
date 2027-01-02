//! Private copies: a user's working version of one file, started from a git
//! commit (or empty for a new file), with numbered saved versions.
//!
//! Copies are private: only the owner sees and changes theirs, and
//! administrators may look at anyone's. Starting a copy, and every change
//! to it, needs `edit` on its path.

use crate::access::Permission;
use crate::api::{ApiError, ApiResult, SharedState, resolve};
use crate::audit;
use crate::auth::CurrentUser;
use crate::paths::valid_commit;
use crate::store::BeginWrite;
use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};

/// The built-in user that owned everything before accounts existed, and
/// that requests act as in single-user mode.
pub const LOCAL_USER: i64 = 1;

/// Largest file a copy may hold.
pub const MAX_SIZE: usize = 2 * 1024 * 1024;

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/copies", post(create).get(list))
        .route("/copies/{id}", get(show).delete(discard))
        .route("/copies/{id}/content", get(current_content))
        .route("/copies/{id}/map", get(map))
        .route("/copies/{id}/check", get(check))
        .route("/copies/{id}/versions", post(save))
        .route(
            "/copies/{id}/versions/{number}/content",
            get(version_content),
        )
        .route("/copies/{id}/restore", post(restore))
        .route("/copies/{id}/rebase", post(rebase))
        .route("/copies/{id}/move", post(move_copy))
        .route("/copies/{id}/overlay", get(overlay).put(set_overlay))
}

/// Largest content-type overlay a copy may hold.
const MAX_OVERLAY: usize = 1024 * 1024;

/// The content-type overlay painted on a copy, as the editor saved it
/// (JSON), or `{}` when none was saved.
async fn overlay(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    load_copy(&state, &user, id, Use::Look).await?;
    let data: Option<String> =
        sqlx::query_scalar("SELECT data FROM copy_overlay WHERE copy_id = ?")
            .bind(id)
            .fetch_optional(&state.store.pool)
            .await?;
    Ok((
        [(header::CONTENT_TYPE, "application/json")],
        data.unwrap_or_else(|| "{}".to_string()),
    )
        .into_response())
}

/// Replaces the overlay. The server only checks that it is a JSON object;
/// the editor knows its shape.
async fn set_overlay(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    body: Bytes,
) -> ApiResult<StatusCode> {
    let copy = load_copy(&state, &user, id, Use::Change).await?;
    require_open(&copy)?;
    if body.len() > MAX_OVERLAY {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "overlay too large",
        ));
    }
    let ok = serde_json::from_slice::<serde_json::Value>(&body).is_ok_and(|v| v.is_object());
    if !ok {
        return Err(ApiError::bad_request("the overlay must be a JSON object"));
    }
    sqlx::query(
        "INSERT INTO copy_overlay (copy_id, data) VALUES (?, ?)
         ON CONFLICT (copy_id) DO UPDATE SET data = excluded.data,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
    )
    .bind(id)
    .bind(String::from_utf8_lossy(&body).into_owned())
    .execute(&state.store.pool)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct VersionInfo {
    pub number: i64,
    pub size: i64,
    pub message: String,
    pub created_at: String,
    pub blob_sha256: String,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct CopyInfo {
    pub id: i64,
    pub path: String,
    pub origin_commit: Option<String>,
    /// The path the copy started from, when it was moved (renamed) since:
    /// its origin is the file there, and committing it deletes that file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub moved_from: Option<String>,
    pub state: String,
    pub created_at: String,
    pub updated_at: String,
    /// The current (highest-numbered) version.
    #[sqlx(skip)]
    pub current: Option<VersionInfo>,
    /// Whether the user asking may change the copy: it is theirs and they
    /// still have `edit` on its path. The client shows the copy read-only
    /// otherwise (the server checks again on every change).
    #[sqlx(skip)]
    pub can_edit: bool,
    /// The open review request the copy is in, if any (in the list).
    #[sqlx(skip)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<i64>,
}

impl CopyInfo {
    /// The path of the file the copy started from.
    pub fn origin_path(&self) -> &str {
        self.moved_from.as_deref().unwrap_or(&self.path)
    }
}

fn not_found() -> ApiError {
    ApiError::not_found("no such copy")
}

/// What a handler does with a copy.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Use {
    /// Read it: the owner, or an administrator.
    Look,
    /// Change it: the owner, who still has `edit` on its path.
    Change,
    /// Discard it: the owner.
    Discard,
}

/// A copy the user may use as asked, or 404 (403 when the owner has lost
/// `edit` on the path).
async fn load_copy(
    state: &SharedState,
    user: &CurrentUser,
    id: i64,
    usage: Use,
) -> ApiResult<CopyInfo> {
    let row: Option<(i64, CopyInfo)> = sqlx::query_as::<_, CopyRow>(
        "SELECT owner_id, id, path, origin_commit, moved_from, state, created_at, updated_at
         FROM copy WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(&state.store.pool)
    .await?
    .map(|r| (r.owner_id, r.copy));
    let (owner, mut copy) = row.ok_or_else(not_found)?;
    let mine = owner == user.id;
    if !mine && !(usage == Use::Look && user.is_admin) {
        return Err(not_found());
    }
    let access = user.access(state).await?;
    if usage == Use::Change {
        crate::auth::require(&access, &copy.path, Permission::Edit)?;
    }
    copy.can_edit = mine && can_edit(&access, &copy.path);
    copy.current = current_version(state, id).await?;
    Ok(copy)
}

/// Whether `access` lets its user change a copy of `path`.
fn can_edit(access: &crate::access::Access, path: &str) -> bool {
    access.can(path, Permission::Read) && access.can(path, Permission::Edit)
}

#[derive(sqlx::FromRow)]
struct CopyRow {
    owner_id: i64,
    #[sqlx(flatten)]
    copy: CopyInfo,
}

pub(crate) async fn current_version(
    state: &SharedState,
    id: i64,
) -> ApiResult<Option<VersionInfo>> {
    Ok(sqlx::query_as(
        "SELECT number, size, message, created_at, blob_sha256 FROM copy_version
         WHERE copy_id = ? ORDER BY number DESC LIMIT 1",
    )
    .bind(id)
    .fetch_optional(&state.store.pool)
    .await?)
}

/// Adds version `number` with `content`. The UNIQUE (copy_id, number)
/// constraint turns a lost race into an error instead of a fork.
async fn add_version(
    state: &SharedState,
    id: i64,
    number: i64,
    content: &[u8],
    message: &str,
    reason: &'static str,
) -> ApiResult<VersionInfo> {
    let sha = state.store.put_blob(content).await?;
    let mut tx = state.store.pool.begin_write().await?;
    let inserted = sqlx::query(
        "INSERT INTO copy_version (copy_id, number, blob_sha256, size, message)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(number)
    .bind(&sha)
    .bind(content.len() as i64)
    .bind(message)
    .execute(&mut *tx)
    .await;
    if let Err(sqlx::Error::Database(e)) = &inserted
        && e.is_unique_violation()
    {
        return Err(ApiError::conflict(
            "the copy was saved elsewhere; reload it",
        ));
    }
    inserted?;
    sqlx::query("UPDATE copy SET updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    state.metrics.version_saved(reason);
    // Sync profiles that lay this copy on see it at once.
    state.sync.changed();
    Ok(sqlx::query_as(
        "SELECT number, size, message, created_at, blob_sha256 FROM copy_version
         WHERE copy_id = ? AND number = ?",
    )
    .bind(id)
    .bind(number)
    .fetch_one(&state.store.pool)
    .await?)
}

#[derive(Deserialize)]
struct CreateCopy {
    path: String,
    /// Commit to start from; default: the branch head.
    commit: Option<String>,
    /// Start a new file instead of copying one from git.
    #[serde(default)]
    new: bool,
    /// Initial content of a new file.
    content: Option<String>,
    /// Initial content of a new file, base64-encoded (for images).
    content_base64: Option<String>,
}

async fn create(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<CreateCopy>,
) -> ApiResult<Response> {
    let (repo, rel) = resolve(&state, &req.path)?;
    user.require(&state, &req.path, Permission::Edit).await?;
    let existing: Option<i64> = sqlx::query_scalar(
        "SELECT id FROM copy WHERE owner_id = ? AND path = ? AND state != 'committed'",
    )
    .bind(user.id)
    .bind(&req.path)
    .fetch_optional(&state.store.pool)
    .await?;
    if let Some(id) = existing {
        return Ok((
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": "you already have a copy of this file", "copy_id": id })),
        )
            .into_response());
    }

    let (origin, content, message) = if req.new {
        if repo.content(rel, None).await.is_ok() {
            return Err(ApiError::conflict("the file already exists in git"));
        }
        let content = match (req.content, req.content_base64) {
            (Some(_), Some(_)) => {
                return Err(ApiError::bad_request(
                    "give content or content_base64, not both",
                ));
            }
            (_, Some(b64)) => {
                use base64::Engine as _;
                base64::engine::general_purpose::STANDARD
                    .decode(b64.trim())
                    .map_err(|_| ApiError::bad_request("content_base64 is not base64"))?
            }
            (text, None) => text.unwrap_or_default().into_bytes(),
        };
        (None, content, "New file".to_string())
    } else {
        if req.content.is_some() || req.content_base64.is_some() {
            return Err(ApiError::bad_request("content is only for new files"));
        }
        let commit = match req.commit.as_deref() {
            Some(c) if !valid_commit(c) => return Err(ApiError::bad_request("invalid commit")),
            Some(c) => repo.resolve_commit(c).await?,
            None => repo.head().await?,
        };
        let content = repo.content(rel, Some(&commit)).await?;
        // Text in another encoding (no NUL bytes, unlike images): editing
        // it as UTF-8 would change every other character, so not at all.
        if !req.path.ends_with(".png")
            && !content.contains(&0)
            && let Err(e) = std::str::from_utf8(&content)
        {
            return Err(ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                crate::api::not_utf8(&content, &e),
            ));
        }
        let message = format!("Started from {}", &commit[..commit.len().min(9)]);
        (Some(commit), content, message)
    };
    if content.len() > MAX_SIZE {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "file too large",
        ));
    }

    // The copy and its first version go in together: a copy without a
    // version would block this path for good. Two requests at once meet
    // the one-open-copy-per-path index; the loser gets the same 409.
    let sha = state.store.put_blob(&content).await?;
    let mut tx = state.store.pool.begin_write().await?;
    let inserted: Result<i64, sqlx::Error> = sqlx::query_scalar(
        "INSERT INTO copy (owner_id, path, origin_commit) VALUES (?, ?, ?) RETURNING id",
    )
    .bind(user.id)
    .bind(&req.path)
    .bind(&origin)
    .fetch_one(&mut *tx)
    .await;
    let id = match inserted {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            drop(tx);
            let id: Option<i64> = sqlx::query_scalar(
                "SELECT id FROM copy WHERE owner_id = ? AND path = ? AND state != 'committed'",
            )
            .bind(user.id)
            .bind(&req.path)
            .fetch_optional(&state.store.pool)
            .await?;
            return Ok((
                StatusCode::CONFLICT,
                Json(serde_json::json!({ "error": "you already have a copy of this file", "copy_id": id })),
            )
                .into_response());
        }
        r => r?,
    };
    sqlx::query(
        "INSERT INTO copy_version (copy_id, number, blob_sha256, size, message)
         VALUES (?, 1, ?, ?, ?)",
    )
    .bind(id)
    .bind(&sha)
    .bind(content.len() as i64)
    .bind(&message)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    state.metrics.version_saved("start");
    audit::record(
        &state.store.pool,
        Some(&user),
        "copy_started",
        Some(&req.path),
        serde_json::json!({ "copy": id, "origin_commit": origin }),
    )
    .await;
    let copy = load_copy(&state, &user, id, Use::Look).await?;
    Ok((StatusCode::CREATED, Json(copy)).into_response())
}

async fn list(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Vec<CopyInfo>>> {
    let mut copies: Vec<CopyInfo> = sqlx::query_as(
        "SELECT id, path, origin_commit, moved_from, state, created_at, updated_at
         FROM copy WHERE owner_id = ? AND state != 'committed'
         ORDER BY updated_at DESC, id DESC",
    )
    .bind(user.id)
    .fetch_all(&state.store.pool)
    .await?;
    let access = user.access(&state).await?;
    for c in &mut copies {
        c.current = current_version(&state, c.id).await?;
        c.can_edit = can_edit(&access, &c.path);
        c.request_id = crate::requests::open_for_copy(&state.store.pool, c.id)
            .await?
            .map(|(id, _)| id);
    }
    Ok(Json(copies))
}

#[derive(Serialize)]
struct CopyDetail {
    #[serde(flatten)]
    copy: CopyInfo,
    /// Newest first.
    versions: Vec<VersionInfo>,
    /// The newest commit that changed the file in git, if any.
    latest_commit: Option<String>,
    /// Whether the file in git differs from the copy's starting point (it
    /// changed, was deleted, or a new file now exists).
    changed_in_git: bool,
    /// A moved copy's new path has a file in git now: it cannot be
    /// committed there.
    path_taken: bool,
    /// The copy's open review request, if it has one.
    request: Option<OpenRequest>,
    /// Whether the user may commit it without review: it is theirs, they
    /// have `commit` on its path, review is optional there and it is not
    /// a map.
    can_commit: bool,
}

#[derive(Serialize)]
struct OpenRequest {
    id: i64,
    state: String,
}

async fn show(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Json<CopyDetail>> {
    let copy = load_copy(&state, &user, id, Use::Look).await?;
    let versions: Vec<VersionInfo> = sqlx::query_as(
        "SELECT number, size, message, created_at, blob_sha256 FROM copy_version
         WHERE copy_id = ? ORDER BY number DESC",
    )
    .bind(id)
    .fetch_all(&state.store.pool)
    .await?;
    let (repo, rel) = resolve(&state, copy.origin_path())?;
    let latest_commit = repo
        .history(rel, 1)
        .await
        .ok()
        .and_then(|h| h.into_iter().next())
        .map(|e| e.commit);
    let now = repo.blob_id("HEAD", rel).await?;
    let then = match &copy.origin_commit {
        Some(c) => repo.blob_id(c, rel).await?,
        None => None,
    };
    // A moved copy's new path, taken in git since.
    let path_taken = match &copy.moved_from {
        Some(_) => {
            let (repo, rel) = resolve(&state, &copy.path)?;
            repo.blob_id("HEAD", rel).await?.is_some()
        }
        None => false,
    };
    let request = crate::requests::open_for_copy(&state.store.pool, id)
        .await?
        .map(|(id, state)| OpenRequest { id, state });
    let access = user.access(&state).await?;
    // A moved copy deletes the file it came from: that path too.
    let can_commit = copy.can_edit
        && [copy.path.as_str(), copy.origin_path()]
            .iter()
            .all(|p| access.can(p, crate::access::Permission::Commit))
        && match versions.first() {
            Some(v) => {
                let patterns = crate::requests::optional_patterns(&state.store.pool).await?;
                let bytes = state.store.get_blob(&v.blob_sha256).await?;
                let old = match &copy.origin_commit {
                    Some(c) => repo.content(rel, Some(c)).await.ok(),
                    None => None,
                };
                let mut contents: Vec<&[u8]> = vec![&bytes];
                contents.extend(old.as_deref());
                crate::requests::review_optional(&patterns, &copy.path, &contents)
                    && crate::requests::review_optional(&patterns, copy.origin_path(), &contents)
            }
            None => false,
        };
    Ok(Json(CopyDetail {
        copy,
        versions,
        latest_commit,
        changed_in_git: now != then,
        path_taken,
        request,
        can_commit,
    }))
}

async fn discard(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    let copy = load_copy(&state, &user, id, Use::Discard).await?;
    if crate::requests::open_for_copy(&state.store.pool, id)
        .await?
        .is_some()
    {
        return Err(ApiError::conflict(
            "the copy has an open review request; withdraw it first",
        ));
    }
    let done = sqlx::query("DELETE FROM copy WHERE id = ? AND owner_id = ? AND state = 'open'")
        .bind(id)
        .bind(user.id)
        .execute(&state.store.pool)
        .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::conflict("only open copies can be discarded"));
    }
    audit::record(
        &state.store.pool,
        Some(&user),
        "copy_discarded",
        Some(&copy.path),
        serde_json::json!({ "copy": id }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// Refuses changes to a copy that is no longer open (submitted or done).
fn require_open(copy: &CopyInfo) -> ApiResult<()> {
    if copy.state != "open" {
        return Err(ApiError::conflict("the copy is not open for editing"));
    }
    Ok(())
}

pub(crate) fn bytes_response(bytes: Vec<u8>, path: &str) -> Response {
    (
        [
            (header::CONTENT_TYPE, crate::api::content_type(path, &bytes)),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        bytes,
    )
        .into_response()
}

async fn version_bytes(
    state: &SharedState,
    user: &CurrentUser,
    id: i64,
    number: Option<i64>,
    usage: Use,
) -> ApiResult<(CopyInfo, Vec<u8>)> {
    let copy = load_copy(state, user, id, usage).await?;
    let sha: Option<String> = match number {
        Some(n) => {
            sqlx::query_scalar(
                "SELECT blob_sha256 FROM copy_version WHERE copy_id = ? AND number = ?",
            )
            .bind(id)
            .bind(n)
            .fetch_optional(&state.store.pool)
            .await?
        }
        None => copy.current.as_ref().map(|v| v.blob_sha256.clone()),
    };
    let sha = sha.ok_or_else(|| ApiError::not_found("no such version"))?;
    let bytes = state.store.get_blob(&sha).await?;
    Ok((copy, bytes))
}

async fn current_content(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    let (copy, bytes) = version_bytes(&state, &user, id, None, Use::Look).await?;
    Ok(bytes_response(bytes, &copy.path))
}

async fn version_content(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path((id, number)): Path<(i64, i64)>,
) -> ApiResult<Response> {
    let (copy, bytes) = version_bytes(&state, &user, id, Some(number), Use::Look).await?;
    Ok(bytes_response(bytes, &copy.path))
}

#[derive(Deserialize)]
struct VersionQuery {
    version: Option<i64>,
}

/// The problems in a version (the current one by default): what does not
/// work in the game, and what is likely a mistake, per kind of file. The
/// user's other open copies count as existing.
async fn check(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<VersionQuery>,
) -> ApiResult<Response> {
    let (copy, bytes) = version_bytes(&state, &user, id, q.version, Use::Look).await?;
    let version = q
        .version
        .or_else(|| copy.current.as_ref().map(|v| v.number));
    let problems = crate::validate::check(&state, user.id, id, &copy.path, &bytes).await;
    Ok(Json(serde_json::json!({ "version": version, "problems": problems })).into_response())
}

async fn map(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<VersionQuery>,
) -> ApiResult<Response> {
    let (_, bytes) = version_bytes(&state, &user, id, q.version, Use::Look).await?;
    crate::api::map_response(bytes)
}

#[derive(Deserialize)]
struct SaveQuery {
    #[serde(default)]
    message: String,
}

/// Saves a new version. `If-Match` must name the current version number,
/// so two tabs cannot silently overwrite each other.
async fn save(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<SaveQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<Response> {
    let copy = load_copy(&state, &user, id, Use::Change).await?;
    require_open(&copy)?;
    let current = copy.current.as_ref().map_or(0, |v| v.number);
    let expected = headers
        .get(header::IF_MATCH)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.trim().trim_matches('"'))
        .ok_or_else(|| {
            ApiError::new(
                StatusCode::PRECONDITION_REQUIRED,
                "If-Match: <current version> is required",
            )
        })?;
    if expected != current.to_string() {
        return Err(ApiError::conflict(
            "the copy was saved elsewhere; reload it",
        ));
    }
    if body.len() > MAX_SIZE {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "file too large",
        ));
    }
    if copy
        .current
        .as_ref()
        .is_some_and(|v| v.blob_sha256 == crate::store::sha256_hex(&body))
    {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "nothing changed since the current version",
        ));
    }
    let message = q.message.trim();
    let version = add_version(&state, id, current + 1, &body, message, "save").await?;
    Ok((StatusCode::CREATED, Json(version)).into_response())
}

#[derive(Deserialize)]
struct RestoreRequest {
    version: i64,
}

/// Makes an old version current by saving its content as a new version.
async fn restore(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(req): Json<RestoreRequest>,
) -> ApiResult<Response> {
    let (copy, bytes) = version_bytes(&state, &user, id, Some(req.version), Use::Change).await?;
    require_open(&copy)?;
    let current = copy.current.as_ref().map_or(0, |v| v.number);
    if req.version == current {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "that version is already current",
        ));
    }
    let version = add_version(
        &state,
        id,
        current + 1,
        &bytes,
        &format!("Restored version {}", req.version),
        "restore",
    )
    .await?;
    Ok((StatusCode::CREATED, Json(version)).into_response())
}

#[derive(Deserialize)]
struct MoveCopy {
    path: String,
}

/// Moves (renames) a copy to another path in the same repository. A copy
/// of a file in git remembers the path it started from: committing it
/// adds the file at the new path and deletes the old one. Needs `edit` on
/// both paths, and no file in git at the new one (but moving back).
async fn move_copy(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(req): Json<MoveCopy>,
) -> ApiResult<Json<CopyInfo>> {
    let copy = load_copy(&state, &user, id, Use::Change).await?;
    require_open(&copy)?;
    if crate::requests::open_for_copy(&state.store.pool, id)
        .await?
        .is_some()
    {
        return Err(ApiError::conflict(
            "the copy has an open review request; withdraw it first",
        ));
    }
    let path = req.path.trim().to_string();
    if path == copy.path {
        return Err(ApiError::bad_request("the copy is already there"));
    }
    let (repo, rel) = resolve(&state, &path)?;
    let (from_repo, _) = resolve(&state, &copy.path)?;
    if repo.name != from_repo.name {
        return Err(ApiError::bad_request(format!(
            "a file is moved within {} only",
            from_repo.label()
        )));
    }
    let access = user.access(&state).await?;
    crate::auth::require(&access, &path, Permission::Edit)?;
    crate::auth::require(&access, copy.origin_path(), Permission::Edit)?;
    let back = copy.origin_commit.is_some() && path == copy.origin_path();
    if !back && repo.blob_id("HEAD", rel).await?.is_some() {
        return Err(ApiError::conflict(format!("{path} already exists in git")));
    }
    let moved_from = match &copy.origin_commit {
        Some(_) if !back => Some(copy.origin_path().to_string()),
        _ => None,
    };
    let done = sqlx::query(
        "UPDATE copy SET path = ?, moved_from = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ? AND state = 'open'",
    )
    .bind(&path)
    .bind(&moved_from)
    .bind(id)
    .execute(&state.store.pool)
    .await;
    match done {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            return Err(ApiError::conflict(format!(
                "you already have a copy of {path}"
            )));
        }
        other => other?,
    };
    state.sync.changed();
    audit::record(
        &state.store.pool,
        Some(&user),
        "copy_moved",
        Some(&path),
        serde_json::json!({ "copy": id, "from": copy.path }),
    )
    .await;
    Ok(Json(load_copy(&state, &user, id, Use::Look).await?))
}

#[derive(Serialize)]
struct RebaseResult {
    /// The commit the copy now starts from.
    origin_commit: String,
    /// The new version, if merging changed the copy's content.
    version: Option<VersionInfo>,
}

/// Brings the changes made to the file in git since the copy started into
/// the copy (a three-way merge), and moves the copy's starting point to the
/// branch head. Refuses, changing nothing, when the changes conflict.
async fn rebase(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    let (copy, ours) = version_bytes(&state, &user, id, None, Use::Change).await?;
    require_open(&copy)?;
    let (repo, rel) = resolve(&state, copy.origin_path())?;
    let head = repo.head().await?;
    let Some(origin) = copy.origin_commit.clone() else {
        return Err(match repo.blob_id(&head, rel).await? {
            Some(_) => ApiError::conflict(
                "a file with this name has been added in git; start a copy of it instead",
            ),
            None => ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "a new file has nothing to bring in",
            ),
        });
    };
    let theirs = match repo.blob_id(&head, rel).await? {
        Some(_) => repo.content(rel, Some(&head)).await?,
        None => {
            return Err(ApiError::conflict("the file has been deleted in git"));
        }
    };
    let base = repo.content(rel, Some(&origin)).await?;

    let conflict = |n: usize, details: Vec<String>| {
        state
            .metrics
            .rebase_conflicts
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        (
            StatusCode::CONFLICT,
            Json(serde_json::json!({
                "error": format!("{n} change(s) in git conflict with your edits; nothing was changed"),
                "conflicts": n,
                "details": details,
            })),
        )
            .into_response()
    };
    let merged = if base == theirs {
        ours.clone()
    } else if ours.starts_with(b"arch map") {
        // Maps merge tile by tile (see cf_formats::merge_maps).
        let text = |b: &[u8]| crate::api::utf8_text(b.to_vec());
        let (b, o, t) = (text(&base)?, text(&ours)?, text(&theirs)?);
        let outcome = cf_formats::merge_maps(&b, &o, &t, cf_formats::Sides::COPY).map_err(|e| {
            ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                format!("cannot merge: {e}; fix the copy in the Text tab first"),
            )
        })?;
        if !outcome.conflicts.is_empty() {
            return Ok(conflict(outcome.conflicts.len(), outcome.conflicts));
        }
        outcome.text.into_bytes()
    } else {
        let (merged, conflicts) =
            crate::repo::Repository::merge_file(&base, &ours, &theirs).await?;
        if conflicts > 0 {
            return Ok(conflict(conflicts, Vec::new()));
        }
        merged
    };
    if merged.len() > MAX_SIZE {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "file too large",
        ));
    }

    let version = if merged != ours {
        let current = copy.current.as_ref().map_or(0, |v| v.number);
        let short = &head[..head.len().min(9)];
        Some(
            add_version(
                &state,
                id,
                current + 1,
                &merged,
                &format!("Brought in changes from git ({short})"),
                "rebase",
            )
            .await?,
        )
    } else {
        None
    };
    sqlx::query("UPDATE copy SET origin_commit = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
        .bind(&head)
        .bind(id)
        .execute(&state.store.pool)
        .await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "copy_rebased",
        Some(&copy.path),
        serde_json::json!({ "copy": id, "onto": head }),
    )
    .await;
    Ok(Json(RebaseResult {
        origin_commit: head,
        version,
    })
    .into_response())
}
