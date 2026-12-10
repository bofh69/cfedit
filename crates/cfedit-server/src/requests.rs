//! Review requests: a proposal to commit a private copy's current version
//! to its path. Reviewers see the changes against the copy's origin, the
//! checks of the version, and a thread of comments; one approval from
//! someone other than the author is enough.
//!
//! Who sees a request: its author, administrators, and users with
//! `review` on its path. Opening one needs `submit` on the path.
//!
//! While a request is submitted the copy stays open: the request follows
//! its current version, and an approval names the version the reviewer
//! looked at, so a save in between makes the approval fail instead of
//! approving something unseen. An approved request locks the copy until
//! it is committed or withdrawn. Approval is refused while the version has
//! errors in its checks, or while the file has changed in git since the
//! copy's origin.
//!
//! An approval commits the approved version to the checked-out branch at
//! once (and pushes, where the repository says so), then deletes the copy;
//! the request keeps the record. When the commit fails the request stays
//! approved and says why in its thread, and a reviewer or an administrator
//! can try again; when the file changed in git meanwhile it goes back to
//! the author.
//!
//! A request that changes an `.arc`, `.trs` or `.face` file has the arch
//! impact check ([`crate::impact`]): approving one that removes what files
//! still use needs the reviewer's reason, which goes into the commit
//! message.

use crate::access::{Access, Permission};
use crate::api::{ApiError, ApiResult, SharedState, resolve};
use crate::audit;
use crate::auth::CurrentUser;
use crate::impact::{self, Affected, Limits, Own, Scan};
use crate::repo::{CommitError, GitError, HistoryEntry};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use cf_formats::check::{Level, Problem};
use serde::{Deserialize, Serialize};

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/requests", post(submit).get(list))
        .route("/requests/{id}", get(show))
        .route("/requests/{id}/diff", get(diff))
        .route("/requests/{id}/content", get(content))
        .route("/requests/{id}/map", get(map))
        .route("/requests/{id}/comments", post(comment))
        .route(
            "/requests/{id}/comments/{cid}/resolve",
            post(resolve_comment),
        )
        .route("/requests/{id}/review", post(review))
        .route("/requests/{id}/withdraw", post(withdraw))
        .route("/requests/{id}/resubmit", post(resubmit))
        .route("/requests/{id}/commit", post(commit))
        .route("/requests/{id}/impact", get(impact))
}

/// The states in which a request is still open.
const OPEN: [&str; 3] = ["submitted", "changes_requested", "approved"];

/// Longest title and comment.
const MAX_TITLE: usize = 200;
const MAX_TEXT: usize = 20_000;

/// Files that use affected arches, listed per batch of the impact check.
const IMPACT_BATCH: usize = 50;

/// Newer commits to the file listed on a request.
const MAX_NEWER: usize = 20;

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct RequestRow {
    pub id: i64,
    pub copy_id: Option<i64>,
    pub author_id: Option<i64>,
    pub author: String,
    pub path: String,
    pub origin_commit: Option<String>,
    pub title: String,
    pub description: String,
    pub state: String,
    pub version: Option<i64>,
    #[serde(skip)]
    pub blob_sha256: Option<String>,
    pub reviewer: Option<String>,
    pub commit_hash: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// `SELECT` of a [`RequestRow`], followed by the rest of the query.
macro_rules! select_request {
    ($rest:literal) => {
        concat!(
            "SELECT id, copy_id, author_id, author, path, origin_commit, title, description,
                 state, version, blob_sha256, reviewer, commit_hash, created_at, updated_at
             FROM review_request ",
            $rest
        )
    };
}

fn not_found() -> ApiError {
    ApiError::not_found("no such request")
}

fn is_open(state: &str) -> bool {
    OPEN.contains(&state)
}

/// What the user asking may do with a request.
struct Rights {
    mine: bool,
    /// `review` on the path, and not the author.
    review: bool,
}

fn rights(user: &CurrentUser, access: &Access, r: &RequestRow) -> Option<Rights> {
    let mine = r.author_id == Some(user.id);
    let review =
        !mine && access.can(&r.path, Permission::Read) && access.can(&r.path, Permission::Review);
    (mine || review || user.is_admin).then_some(Rights { mine, review })
}

/// A request the user may see, with what they may do, or 404.
async fn load(state: &SharedState, user: &CurrentUser, id: i64) -> ApiResult<(RequestRow, Rights)> {
    let r: RequestRow = sqlx::query_as(select_request!("WHERE id = ?"))
        .bind(id)
        .fetch_optional(&state.store.pool)
        .await?
        .ok_or_else(not_found)?;
    let access = user.access(state).await?;
    let rights = rights(user, &access, &r).ok_or_else(not_found)?;
    Ok((r, rights))
}

/// The copy behind an open request: its origin and current version.
struct Live {
    origin_commit: Option<String>,
    version: i64,
    blob: String,
}

async fn live_copy(state: &SharedState, r: &RequestRow) -> ApiResult<Option<Live>> {
    let Some(copy) = r.copy_id else {
        return Ok(None);
    };
    let origin: Option<Option<String>> =
        sqlx::query_scalar("SELECT origin_commit FROM copy WHERE id = ?")
            .bind(copy)
            .fetch_optional(&state.store.pool)
            .await?;
    let Some(origin_commit) = origin else {
        return Ok(None);
    };
    let Some(v) = crate::copies::current_version(state, copy).await? else {
        return Ok(None);
    };
    Ok(Some(Live {
        origin_commit,
        version: v.number,
        blob: v.blob_sha256,
    }))
}

/// What the request proposes: the copy's current version while the
/// request is open and not yet approved, else the version kept with it.
struct Shown {
    origin_commit: Option<String>,
    version: Option<i64>,
    blob: Option<String>,
}

async fn shown(state: &SharedState, r: &RequestRow) -> ApiResult<Shown> {
    let live = live_copy(state, r).await?;
    let follows = matches!(r.state.as_str(), "submitted" | "changes_requested");
    Ok(match live {
        Some(l) if follows => Shown {
            origin_commit: l.origin_commit,
            version: Some(l.version),
            blob: Some(l.blob),
        },
        Some(l) => Shown {
            origin_commit: l.origin_commit,
            version: r.version,
            blob: r.blob_sha256.clone(),
        },
        None => Shown {
            origin_commit: r.origin_commit.clone(),
            version: r.version,
            blob: r.blob_sha256.clone(),
        },
    })
}

/// The proposed content, or 410 when it is no longer kept.
async fn new_bytes(state: &SharedState, s: &Shown) -> ApiResult<Vec<u8>> {
    let sha = s
        .blob
        .as_deref()
        .ok_or_else(|| ApiError::new(StatusCode::GONE, "the proposed version is gone"))?;
    Ok(state.store.get_blob(sha).await?)
}

/// The file at the copy's origin; `None` for a new file.
async fn old_bytes(
    state: &SharedState,
    path: &str,
    origin: Option<&str>,
) -> ApiResult<Option<Vec<u8>>> {
    let Some(commit) = origin else {
        return Ok(None);
    };
    let (repo, rel) = resolve(state, path)?;
    match repo.content(rel, Some(commit)).await {
        Ok(b) => Ok(Some(b)),
        Err(GitError::NotFound) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Whether the file in git differs from the copy's origin (changed,
/// deleted, or a new file now there).
async fn stale(state: &SharedState, path: &str, origin: Option<&str>) -> ApiResult<bool> {
    let (repo, rel) = resolve(state, path)?;
    let now = repo.blob_id("HEAD", rel).await?;
    let then = match origin {
        Some(c) => repo.blob_id(c, rel).await?,
        None => None,
    };
    Ok(now != then)
}

/// The checks of the proposed version, asked as its author would: their
/// other open copies count as existing.
async fn problems(state: &SharedState, r: &RequestRow, bytes: &[u8]) -> Vec<Problem> {
    crate::validate::check(
        state,
        r.author_id.unwrap_or(0),
        r.copy_id.unwrap_or(0),
        &r.path,
        bytes,
    )
    .await
}

/// For a request that changes an `.arc`, `.trs` or `.face` file: what it
/// removes or changes, and the proposed text. `None` for other files, and
/// for a new file (nothing can use what it defines yet).
async fn arch_change(
    state: &SharedState,
    r: &RequestRow,
    s: &Shown,
) -> ApiResult<Option<(Vec<Affected>, String)>> {
    if !impact::checks(&r.path) {
        return Ok(None);
    }
    let Some(old) = old_bytes(state, &r.path, s.origin_commit.as_deref()).await? else {
        return Ok(None);
    };
    let new = String::from_utf8_lossy(&new_bytes(state, s).await?).into_owned();
    let Some(mut affected) = impact::affected(&r.path, &String::from_utf8_lossy(&old), &new) else {
        return Ok(None);
    };
    // Maps hold arches, not faces or lists: the arches that use what
    // changed are affected through it. Without an arch index, only direct
    // uses are found.
    if affected.iter().any(|a| a.kind != impact::Kind::Arch)
        && let Ok(index) = crate::api::arch_index(state).await
    {
        let through = impact::through_arches(&affected, &index.arches);
        affected.extend(through);
    }
    Ok(Some((affected, new)))
}

/// How many files and copies use what the change removes, readable by
/// the reviewer or not.
async fn breaking(
    state: &SharedState,
    r: &RequestRow,
    affected: &[Affected],
    text: &str,
) -> ApiResult<usize> {
    let removed: Vec<Affected> = affected.iter().filter(|a| a.breaks()).cloned().collect();
    if removed.is_empty() {
        return Ok(0);
    }
    let own = Own {
        path: &r.path,
        text,
    };
    let mut all = Scan::default();
    impact::scan(state, &removed, &own, &mut all, None).await?;
    let copies = impact::in_copies(state, &removed, r.copy_id).await?;
    Ok(all.rows.len() + copies.breaks)
}

#[derive(Deserialize)]
struct ImpactQuery {
    /// Check the next batch of files.
    #[serde(default)]
    more: bool,
    /// Check every file that is left.
    #[serde(default)]
    all: bool,
    /// Throw away what was found and start over.
    #[serde(default)]
    restart: bool,
    /// The scan the page has rows of, and how many: only the rows after
    /// those are sent.
    #[serde(default)]
    scan: Option<String>,
    #[serde(default)]
    known: usize,
}

#[derive(Serialize)]
struct Impact {
    /// What the change removes or alters (empty for other files), arches
    /// affected through a face or treasure list included.
    affected: Vec<Affected>,
    /// What was found so far, as the reader may see it (`None` when there
    /// is nothing to look for).
    #[serde(flatten)]
    scan: Option<impact::Shown>,
}

/// The arch impact check: what was found so far of the files that use
/// what the request removes or changes, and, when asked, the next batch
/// (or all the rest). What was found is kept with the request.
async fn impact(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<ImpactQuery>,
) -> ApiResult<Json<Impact>> {
    let (r, _) = load(&state, &user, id).await?;
    let s = shown(&state, &r).await?;
    let Some((affected, text)) = arch_change(&state, &r, &s).await? else {
        return Ok(Json(Impact {
            affected: Vec::new(),
            scan: None,
        }));
    };
    if affected.is_empty() {
        return Ok(Json(Impact {
            affected,
            scan: None,
        }));
    }
    // What the scan read: the version proposed, and every repository head.
    let key = format!(
        "{} {}",
        s.blob.as_deref().unwrap_or(""),
        impact::heads(&state).await?
    );
    let saved: Option<(String, String)> =
        sqlx::query_as("SELECT key, scan FROM impact_scan WHERE request_id = ?")
            .bind(id)
            .fetch_optional(&state.store.pool)
            .await?;
    let kept = saved
        .filter(|(k, _)| *k == key && !q.restart)
        .and_then(|(_, scan)| serde_json::from_str::<Scan>(&scan).ok());
    let fresh = kept.is_none();
    let mut scan = kept.unwrap_or_else(Scan::started);
    if fresh || ((q.more || q.all) && scan.next.is_some()) {
        let own = Own {
            path: &r.path,
            text: &text,
        };
        let limits = Limits {
            rows: if q.all { usize::MAX } else { IMPACT_BATCH },
            time: std::time::Duration::from_secs(if q.all { 60 } else { 3 }),
        };
        impact::scan(&state, &affected, &own, &mut scan, Some(limits)).await?;
        if fresh {
            scan.copies = impact::in_copies(&state, &affected, r.copy_id).await?;
            scan.breaking = breaking(&state, &r, &affected, &text).await?;
        }
        sqlx::query(
            "INSERT INTO impact_scan (request_id, key, scan) VALUES (?, ?, ?)
             ON CONFLICT (request_id) DO UPDATE SET key = excluded.key, scan = excluded.scan,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
        )
        .bind(id)
        .bind(&key)
        .bind(
            serde_json::to_string(&scan)
                .map_err(|e| ApiError::internal("saving the impact scan", e))?,
        )
        .execute(&state.store.pool)
        .await?;
    }
    let access = user.access(&state).await?;
    Ok(Json(Impact {
        affected,
        scan: Some(scan.shown(&access).since(q.scan.as_deref(), q.known)),
    }))
}

/// Why the request cannot be approved now, if anything stops it.
async fn blockers(
    state: &SharedState,
    r: &RequestRow,
    s: &Shown,
    problems: &[Problem],
) -> ApiResult<Vec<String>> {
    let mut out = Vec::new();
    if r.state != "submitted" {
        return Ok(out);
    }
    let errors = problems.iter().filter(|p| p.level == Level::Error).count();
    if errors > 0 {
        out.push(format!(
            "The checks found {errors} error{} in version {}.",
            if errors == 1 { "" } else { "s" },
            s.version.unwrap_or_default()
        ));
    }
    if stale(state, &r.path, s.origin_commit.as_deref()).await? {
        out.push(
            "The file has changed in git since the copy was started: the author must bring in those changes first."
                .into(),
        );
    }
    Ok(out)
}

async fn add_event(
    tx: &mut sqlx::SqliteConnection,
    request: i64,
    user: &CurrentUser,
    kind: &str,
    body: &str,
    version: Option<i64>,
) -> ApiResult<()> {
    sqlx::query(
        "INSERT INTO review_comment (request_id, author_id, author, kind, body, version)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(request)
    .bind(user.id)
    .bind(&user.display_name)
    .bind(kind)
    .bind(body)
    .bind(version)
    .execute(tx)
    .await?;
    Ok(())
}

fn clean_text(text: Option<String>, what: &str) -> ApiResult<String> {
    let text = text.unwrap_or_default().trim().to_string();
    if text.len() > MAX_TEXT {
        return Err(ApiError::bad_request(format!("the {what} is too long")));
    }
    Ok(text)
}

#[derive(Deserialize)]
struct SubmitRequest {
    copy_id: i64,
    title: Option<String>,
    description: Option<String>,
}

/// Opens a request for the user's copy.
async fn submit(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<SubmitRequest>,
) -> ApiResult<Response> {
    let row: Option<(i64, String, Option<String>, String)> =
        sqlx::query_as("SELECT owner_id, path, origin_commit, state FROM copy WHERE id = ?")
            .bind(req.copy_id)
            .fetch_optional(&state.store.pool)
            .await?;
    let Some((owner, path, origin, copy_state)) = row.filter(|r| r.0 == user.id) else {
        return Err(ApiError::not_found("no such copy"));
    };
    user.require(&state, &path, Permission::Submit).await?;
    if copy_state != "open" {
        return Err(ApiError::conflict("the copy is not open"));
    }
    let open: Option<i64> = sqlx::query_scalar(
        "SELECT id FROM review_request WHERE copy_id = ?
           AND state IN ('submitted', 'changes_requested', 'approved')",
    )
    .bind(req.copy_id)
    .fetch_optional(&state.store.pool)
    .await?;
    if let Some(id) = open {
        return Ok((
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": "this copy already has an open request", "request_id": id })),
        )
            .into_response());
    }
    let current = crate::copies::current_version(&state, req.copy_id)
        .await?
        .ok_or_else(|| ApiError::not_found("no such copy"))?;
    let bytes = state.store.get_blob(&current.blob_sha256).await?;
    if let Some(old) = old_bytes(&state, &path, origin.as_deref()).await?
        && old == bytes
    {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "the copy is the same as the file in git: there is nothing to review",
        ));
    }
    let title = req.title.unwrap_or_default().trim().to_string();
    let title = if title.is_empty() {
        format!("{} {path}", if origin.is_some() { "Change" } else { "Add" })
    } else {
        title
    };
    if title.len() > MAX_TITLE {
        return Err(ApiError::bad_request("the title is too long"));
    }
    let description = clean_text(req.description, "description")?;

    let mut tx = state.store.pool.begin().await?;
    let inserted: Result<i64, sqlx::Error> = sqlx::query_scalar(
        "INSERT INTO review_request (copy_id, author_id, author, path, origin_commit,
             title, description, version, blob_sha256)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(req.copy_id)
    .bind(owner)
    .bind(&user.display_name)
    .bind(&path)
    .bind(&origin)
    .bind(&title)
    .bind(&description)
    .bind(current.number)
    .bind(&current.blob_sha256)
    .fetch_one(&mut *tx)
    .await;
    let id = match inserted {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            return Err(ApiError::conflict("this copy already has an open request"));
        }
        r => r?,
    };
    add_event(&mut tx, id, &user, "submit", "", Some(current.number)).await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "request_submitted",
        Some(&path),
        serde_json::json!({ "request": id, "copy": req.copy_id, "version": current.number }),
    )
    .await;
    let detail = detail(&state, &user, id).await?;
    Ok((StatusCode::CREATED, Json(detail)).into_response())
}

#[derive(Deserialize)]
struct ListQuery {
    /// `open` (the default), `closed` or `all`.
    #[serde(default)]
    state: Option<String>,
}

#[derive(Serialize)]
struct ListEntry {
    #[serde(flatten)]
    request: RequestRow,
    mine: bool,
    can_review: bool,
    comments: i64,
}

/// The requests the user may see, newest change first.
async fn list(
    State(state): State<SharedState>,
    user: CurrentUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<ListEntry>>> {
    let query = match q.state.as_deref().unwrap_or("open") {
        "open" => select_request!(
            "WHERE state IN ('submitted', 'changes_requested', 'approved')
             ORDER BY updated_at DESC, id DESC LIMIT 500"
        ),
        "closed" => select_request!(
            "WHERE state NOT IN ('submitted', 'changes_requested', 'approved')
             ORDER BY updated_at DESC, id DESC LIMIT 500"
        ),
        "all" => select_request!("ORDER BY updated_at DESC, id DESC LIMIT 500"),
        _ => return Err(ApiError::bad_request("state is open, closed or all")),
    };
    let rows: Vec<RequestRow> = sqlx::query_as(query).fetch_all(&state.store.pool).await?;
    let access = user.access(&state).await?;
    let mut out = Vec::new();
    for r in rows {
        let Some(rights) = rights(&user, &access, &r) else {
            continue;
        };
        let comments: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM review_comment WHERE request_id = ? AND kind = 'comment'",
        )
        .bind(r.id)
        .fetch_one(&state.store.pool)
        .await?;
        out.push(ListEntry {
            can_review: rights.review && r.state == "submitted",
            mine: rights.mine,
            request: r,
            comments,
        });
    }
    Ok(Json(out))
}

#[derive(Serialize, sqlx::FromRow)]
struct Comment {
    id: i64,
    parent_id: Option<i64>,
    author: String,
    kind: String,
    body: String,
    x: Option<i64>,
    y: Option<i64>,
    line: Option<i64>,
    version: Option<i64>,
    resolved: bool,
    created_at: String,
    /// Whether the user asking may mark it resolved.
    #[sqlx(skip)]
    can_resolve: bool,
}

#[derive(Serialize)]
struct Origin {
    commit: String,
    /// The newest commit at or before `commit` that changed the file.
    last_change: Option<HistoryEntry>,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    request: RequestRow,
    /// The copy version the request shows (its current one while open).
    version: Option<i64>,
    origin: Option<Origin>,
    /// Commits to the file since the origin, newest first.
    newer_commits: Vec<HistoryEntry>,
    /// The file in git differs from the origin.
    stale: bool,
    /// The checks of the version shown.
    problems: Vec<Problem>,
    mine: bool,
    /// The user may approve, request changes and reject (once nothing
    /// blocks the approval, for approving).
    can_review: bool,
    /// Why the request cannot be approved now.
    blockers: Vec<String>,
    /// The request is approved but not committed, and the user may try the
    /// commit again.
    can_commit: bool,
    comments: Vec<Comment>,
}

async fn detail(state: &SharedState, user: &CurrentUser, id: i64) -> ApiResult<Detail> {
    let (r, rights) = load(state, user, id).await?;
    let s = shown(state, &r).await?;
    let (repo, rel) = resolve(state, &r.path)?;
    let origin = match &s.origin_commit {
        Some(c) => Some(Origin {
            commit: c.clone(),
            last_change: repo.last_change(c, rel).await.ok().flatten(),
        }),
        None => None,
    };
    let newer_commits = match &s.origin_commit {
        Some(c) if is_open(&r.state) => repo
            .changes_since(c, rel, MAX_NEWER)
            .await
            .unwrap_or_default(),
        _ => Vec::new(),
    };
    let is_stale = is_open(&r.state) && stale(state, &r.path, s.origin_commit.as_deref()).await?;
    let problems = match &s.blob {
        Some(sha) => match state.store.get_blob(sha).await {
            Ok(bytes) => problems(state, &r, &bytes).await,
            Err(_) => Vec::new(),
        },
        None => Vec::new(),
    };
    let blockers = blockers(state, &r, &s, &problems).await?;
    let mut comments: Vec<Comment> = sqlx::query_as(
        "SELECT id, parent_id, author, kind, body, x, y, line, version, resolved, created_at
         FROM review_comment WHERE request_id = ? ORDER BY id",
    )
    .bind(id)
    .fetch_all(&state.store.pool)
    .await?;
    let mine_ids: Vec<i64> =
        sqlx::query_scalar("SELECT id FROM review_comment WHERE request_id = ? AND author_id = ?")
            .bind(id)
            .bind(user.id)
            .fetch_all(&state.store.pool)
            .await?;
    for c in &mut comments {
        c.can_resolve = c.kind == "comment"
            && c.parent_id.is_none()
            && (rights.mine || rights.review || mine_ids.contains(&c.id));
    }
    Ok(Detail {
        version: s.version,
        origin,
        newer_commits,
        stale: is_stale,
        problems,
        mine: rights.mine,
        can_review: rights.review && r.state == "submitted",
        blockers,
        can_commit: r.state == "approved" && (rights.review || user.is_admin),
        comments,
        request: r,
    })
}

async fn show(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    Ok(Json(detail(&state, &user, id).await?).into_response())
}

/// The changes the request proposes, against the copy's origin.
async fn diff(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    let (r, _) = load(&state, &user, id).await?;
    let s = shown(&state, &r).await?;
    let new = new_bytes(&state, &s).await?;
    let old = old_bytes(&state, &r.path, s.origin_commit.as_deref()).await?;
    let git_diff = match &old {
        Some(o) => Some(crate::repo::Repository::diff_bytes(o, &new).await?),
        None => None,
    };
    let changes = crate::api::changes(old, Some(new), git_diff).await?;
    Ok(Json(serde_json::json!({
        "from": s.origin_commit,
        "version": s.version,
        "changes": changes,
    }))
    .into_response())
}

#[derive(Deserialize)]
struct SideQuery {
    /// `old` (the origin) or `new` (the proposed version, the default).
    side: Option<String>,
}

async fn side_bytes(
    state: &SharedState,
    user: &CurrentUser,
    id: i64,
    side: Option<&str>,
) -> ApiResult<(RequestRow, Vec<u8>)> {
    let (r, _) = load(state, user, id).await?;
    let s = shown(state, &r).await?;
    let bytes = match side.unwrap_or("new") {
        "new" => new_bytes(state, &s).await?,
        "old" => old_bytes(state, &r.path, s.origin_commit.as_deref())
            .await?
            .ok_or_else(|| ApiError::not_found("a new file has no old side"))?,
        _ => return Err(ApiError::bad_request("side is old or new")),
    };
    Ok((r, bytes))
}

async fn content(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<SideQuery>,
) -> ApiResult<Response> {
    let (r, bytes) = side_bytes(&state, &user, id, q.side.as_deref()).await?;
    Ok(crate::copies::bytes_response(bytes, &r.path))
}

async fn map(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<SideQuery>,
) -> ApiResult<Response> {
    let (_, bytes) = side_bytes(&state, &user, id, q.side.as_deref()).await?;
    crate::api::map_response(bytes)
}

#[derive(Deserialize)]
struct NewComment {
    body: String,
    parent_id: Option<i64>,
    x: Option<i64>,
    y: Option<i64>,
    line: Option<i64>,
}

/// Adds a comment, or a reply to one. Comments stay possible on closed
/// requests, as a record.
async fn comment(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(c): Json<NewComment>,
) -> ApiResult<Response> {
    let (r, _) = load(&state, &user, id).await?;
    let body = clean_text(Some(c.body), "comment")?;
    if body.is_empty() {
        return Err(ApiError::bad_request("the comment is empty"));
    }
    if c.x.is_some() != c.y.is_some() {
        return Err(ApiError::bad_request("give both x and y, or neither"));
    }
    if [c.x, c.y, c.line].into_iter().flatten().any(|n| n < 0) || c.line == Some(0) {
        return Err(ApiError::bad_request("invalid place"));
    }
    if let Some(parent) = c.parent_id {
        let ok: Option<Option<i64>> = sqlx::query_scalar(
            "SELECT parent_id FROM review_comment WHERE id = ? AND request_id = ? AND kind = 'comment'",
        )
        .bind(parent)
        .bind(id)
        .fetch_optional(&state.store.pool)
        .await?;
        // Replies go to the thread's first comment: one level deep.
        if !matches!(ok, Some(None)) {
            return Err(ApiError::bad_request("no such comment to reply to"));
        }
    }
    let version = shown(&state, &r).await?.version;
    let cid: i64 = sqlx::query_scalar(
        "INSERT INTO review_comment (request_id, parent_id, author_id, author, body, x, y, line, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(id)
    .bind(c.parent_id)
    .bind(user.id)
    .bind(&user.display_name)
    .bind(&body)
    .bind(c.x)
    .bind(c.y)
    .bind(c.line)
    .bind(version)
    .fetch_one(&state.store.pool)
    .await?;
    touch(&state, id).await?;
    Ok((StatusCode::CREATED, Json(serde_json::json!({ "id": cid }))).into_response())
}

async fn touch(state: &SharedState, id: i64) -> ApiResult<()> {
    sqlx::query(
        "UPDATE review_request SET updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?",
    )
    .bind(id)
    .execute(&state.store.pool)
    .await?;
    Ok(())
}

#[derive(Deserialize)]
struct Resolve {
    resolved: bool,
}

/// Marks a thread resolved, or not: its writer, the request's author or
/// a reviewer may.
async fn resolve_comment(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path((id, cid)): Path<(i64, i64)>,
    Json(req): Json<Resolve>,
) -> ApiResult<StatusCode> {
    let (_, rights) = load(&state, &user, id).await?;
    let row: Option<(Option<i64>, Option<i64>, String)> = sqlx::query_as(
        "SELECT author_id, parent_id, kind FROM review_comment WHERE id = ? AND request_id = ?",
    )
    .bind(cid)
    .bind(id)
    .fetch_optional(&state.store.pool)
    .await?;
    let (writer, parent, kind) = row.ok_or_else(|| ApiError::not_found("no such comment"))?;
    if kind != "comment" || parent.is_some() {
        return Err(ApiError::bad_request(
            "only a thread's first comment is resolved",
        ));
    }
    if !(rights.mine || rights.review || writer == Some(user.id)) {
        return Err(ApiError::forbidden("you may not resolve this comment"));
    }
    sqlx::query("UPDATE review_comment SET resolved = ? WHERE id = ?")
        .bind(req.resolved)
        .bind(cid)
        .execute(&state.store.pool)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Action {
    Approve,
    RequestChanges,
    Reject,
}

#[derive(Deserialize)]
struct Review {
    action: Action,
    #[serde(default)]
    body: Option<String>,
    /// The version the reviewer looked at; an approval is refused when
    /// the copy has been saved since.
    version: Option<i64>,
    /// Why to approve a change that removes arches files still use.
    #[serde(default)]
    breaks_reason: Option<String>,
}

/// Approves, asks for changes, or rejects.
async fn review(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(req): Json<Review>,
) -> ApiResult<Response> {
    let (r, rights) = load(&state, &user, id).await?;
    if rights.mine {
        return Err(ApiError::forbidden("you cannot review your own request"));
    }
    if !rights.review {
        return Err(ApiError::forbidden(format!(
            "you do not have review access to {}",
            r.path
        )));
    }
    let body = clean_text(req.body, "comment")?;
    let allowed = match req.action {
        Action::Approve | Action::RequestChanges => r.state == "submitted",
        Action::Reject => matches!(r.state.as_str(), "submitted" | "changes_requested"),
    };
    if !allowed {
        return Err(ApiError::conflict(format!(
            "the request is {}",
            r.state.replace('_', " ")
        )));
    }
    if req.action == Action::RequestChanges && body.is_empty() {
        return Err(ApiError::bad_request("say what should change"));
    }
    let s = shown(&state, &r).await?;
    let mut breaks_reason: Option<String> = None;
    let mut body = body;
    if req.action == Action::Approve {
        if req.version.is_none() || req.version != s.version {
            return Err(ApiError::conflict(
                "the copy has been saved since you looked at it; look at the new version first",
            ));
        }
        let bytes = new_bytes(&state, &s).await?;
        let problems = problems(&state, &r, &bytes).await;
        let blockers = blockers(&state, &r, &s, &problems).await?;
        if !blockers.is_empty() {
            return Err(ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                blockers.join(" "),
            ));
        }
        if let Some((affected, text)) = arch_change(&state, &r, &s).await? {
            let n = breaking(&state, &r, &affected, &text).await?;
            if n > 0 {
                let reason = clean_text(req.breaks_reason, "reason")?;
                if reason.is_empty() {
                    return Err(ApiError::new(
                        StatusCode::UNPROCESSABLE_ENTITY,
                        format!(
                            "It removes {} that {n} file{} still use{}: say why to approve it anyway.",
                            impact::defines(&r.path),
                            if n == 1 { "" } else { "s" },
                            if n == 1 { "s" } else { "" },
                        ),
                    ));
                }
                let note = format!(
                    "Approved although it breaks {n} file{} that use{} {} it removes: {reason}",
                    if n == 1 { "" } else { "s" },
                    if n == 1 { "s" } else { "" },
                    impact::defines(&r.path),
                );
                body = if body.is_empty() {
                    note
                } else {
                    format!("{body}\n\n{note}")
                };
                breaks_reason = Some(reason);
            }
        }
    }
    let (next, kind, event) = match req.action {
        Action::Approve => ("approved", "approve", "request_approved"),
        Action::RequestChanges => (
            "changes_requested",
            "request_changes",
            "request_changes_requested",
        ),
        Action::Reject => ("rejected", "reject", "request_rejected"),
    };
    let mut tx = state.store.pool.begin().await?;
    // The state is checked again here: two reviewers at once.
    let done = sqlx::query(
        "UPDATE review_request SET state = ?, version = ?, blob_sha256 = ?,
             reviewer_id = ?, reviewer = ?, breaks_reason = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ? AND state = ?",
    )
    .bind(next)
    .bind(s.version)
    .bind(&s.blob)
    .bind(user.id)
    .bind(&user.display_name)
    .bind(&breaks_reason)
    .bind(id)
    .bind(&r.state)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::conflict(
            "the request changed meanwhile; reload it",
        ));
    }
    if req.action == Action::Approve
        && let Some(copy) = r.copy_id
    {
        // Locked until it is committed, or the request is withdrawn.
        sqlx::query("UPDATE copy SET state = 'in_review' WHERE id = ? AND state = 'open'")
            .bind(copy)
            .execute(&mut *tx)
            .await?;
    }
    add_event(&mut tx, id, &user, kind, &body, s.version).await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        event,
        Some(&r.path),
        serde_json::json!({ "request": id, "version": s.version }),
    )
    .await;
    if req.action == Action::Approve {
        commit_request(&state, &user, id).await?;
    }
    Ok(Json(detail(&state, &user, id).await?).into_response())
}

#[derive(Deserialize, Default)]
struct Note {
    #[serde(default)]
    body: Option<String>,
}

/// The author closes the request. An approved, not yet committed request
/// can be withdrawn too, which opens the copy again.
async fn withdraw(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    note: Option<Json<Note>>,
) -> ApiResult<Response> {
    let (r, rights) = load(&state, &user, id).await?;
    if !rights.mine {
        return Err(ApiError::forbidden(
            "only the author can withdraw a request",
        ));
    }
    if !is_open(&r.state) {
        return Err(ApiError::conflict("the request is closed"));
    }
    let body = clean_text(note.unwrap_or_default().0.body, "comment")?;
    let s = shown(&state, &r).await?;
    let mut tx = state.store.pool.begin().await?;
    let done = sqlx::query(
        "UPDATE review_request SET state = 'withdrawn', version = ?, blob_sha256 = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ? AND state = ?",
    )
    .bind(s.version)
    .bind(&s.blob)
    .bind(id)
    .bind(&r.state)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::conflict(
            "the request changed meanwhile; reload it",
        ));
    }
    if let Some(copy) = r.copy_id {
        sqlx::query("UPDATE copy SET state = 'open' WHERE id = ? AND state = 'in_review'")
            .bind(copy)
            .execute(&mut *tx)
            .await?;
    }
    add_event(&mut tx, id, &user, "withdraw", &body, s.version).await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "request_withdrawn",
        Some(&r.path),
        serde_json::json!({ "request": id }),
    )
    .await;
    Ok(Json(detail(&state, &user, id).await?).into_response())
}

/// The author asks for review again after changes were requested.
async fn resubmit(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    note: Option<Json<Note>>,
) -> ApiResult<Response> {
    let (r, rights) = load(&state, &user, id).await?;
    if !rights.mine {
        return Err(ApiError::forbidden(
            "only the author can resubmit a request",
        ));
    }
    if r.state != "changes_requested" {
        return Err(ApiError::conflict(
            "only a request with changes requested can be resubmitted",
        ));
    }
    user.require(&state, &r.path, Permission::Submit).await?;
    let body = clean_text(note.unwrap_or_default().0.body, "comment")?;
    let s = shown(&state, &r).await?;
    let mut tx = state.store.pool.begin().await?;
    let done = sqlx::query(
        "UPDATE review_request SET state = 'submitted', version = ?, blob_sha256 = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ? AND state = 'changes_requested'",
    )
    .bind(s.version)
    .bind(&s.blob)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::conflict(
            "the request changed meanwhile; reload it",
        ));
    }
    add_event(&mut tx, id, &user, "resubmit", &body, s.version).await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "request_resubmitted",
        Some(&r.path),
        serde_json::json!({ "request": id, "version": s.version }),
    )
    .await;
    Ok(Json(detail(&state, &user, id).await?).into_response())
}

/// The open request for a copy, if any: its id and state.
pub async fn open_for_copy(
    pool: &sqlx::SqlitePool,
    copy: i64,
) -> sqlx::Result<Option<(i64, String)>> {
    sqlx::query_as(
        "SELECT id, state FROM review_request WHERE copy_id = ?
           AND state IN ('submitted', 'changes_requested', 'approved')",
    )
    .bind(copy)
    .fetch_optional(pool)
    .await
}

/// Tries the commit of an approved request again, after it failed.
async fn commit(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    let (r, rights) = load(&state, &user, id).await?;
    if !(rights.review || user.is_admin) {
        return Err(ApiError::forbidden(
            "only a reviewer or an administrator can commit a request",
        ));
    }
    if r.state != "approved" {
        return Err(ApiError::conflict(format!(
            "the request is {}",
            r.state.replace('_', " ")
        )));
    }
    commit_request(&state, &user, id).await?;
    Ok(Json(detail(&state, &user, id).await?).into_response())
}

/// A user's git identity for a commit trailer: their git name (else their
/// display name) and git e-mail, if they set one.
async fn trailer_identity(
    state: &SharedState,
    user: Option<i64>,
    fallback: &str,
) -> ApiResult<(String, Option<String>)> {
    let row: Option<(String, Option<String>, Option<String>)> = match user {
        Some(id) => {
            sqlx::query_as("SELECT display_name, git_name, git_email FROM user WHERE id = ?")
                .bind(id)
                .fetch_optional(&state.store.pool)
                .await?
        }
        None => None,
    };
    Ok(match row {
        Some((display, name, email)) => (name.unwrap_or(display), email),
        None => (fallback.to_string(), None),
    })
}

fn trailer(key: &str, (name, email): &(String, Option<String>)) -> String {
    let name = name.replace(['<', '>', '\n'], "");
    match email {
        Some(e) => format!("{key}: {name} <{}>", e.replace(['<', '>', '\n'], "")),
        // Git trailers for people want an address; say who it was anyway.
        None => format!("{key}: {name}"),
    }
}

/// The commit message for a request: its title and description, the file,
/// a link to the request, and who asked and who approved.
pub fn commit_message(
    title: &str,
    description: &str,
    path: &str,
    link: &str,
    author: String,
    reviewer: String,
) -> String {
    let mut m = title.trim().replace('\n', " ");
    m.push_str("\n\n");
    if !description.trim().is_empty() {
        m.push_str(description.trim());
        m.push_str("\n\n");
    }
    m.push_str(&format!(
        "Changes {path}.\nReview: {link}\n\n{author}\n{reviewer}\n"
    ));
    m
}

/// Commits an approved request's version to its repository. On success
/// the request is committed and the copy deleted; on failure the thread
/// says why (and a file changed in git sends the request back to the
/// author). Fails only on database errors.
async fn commit_request(state: &SharedState, user: &CurrentUser, id: i64) -> ApiResult<()> {
    // One commit at a time: a retry racing an approval must find the
    // request committed, not a changed file.
    static COMMITS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = COMMITS.lock().await;
    let r: RequestRow = sqlx::query_as(select_request!("WHERE id = ?"))
        .bind(id)
        .fetch_optional(&state.store.pool)
        .await?
        .ok_or_else(not_found)?;
    if r.state != "approved" {
        return Ok(());
    }
    let s = shown(state, &r).await?;
    let bytes = new_bytes(state, &s).await?;
    let (repo, rel) = resolve(state, &r.path)?;
    let expected = match &s.origin_commit {
        Some(c) => repo.blob_id(c, rel).await?,
        None => None,
    };
    let (reviewer_id, breaks_reason): (Option<i64>, Option<String>) =
        sqlx::query_as("SELECT reviewer_id, breaks_reason FROM review_request WHERE id = ?")
            .bind(id)
            .fetch_one(&state.store.pool)
            .await?;
    let mut description = r.description.trim().to_string();
    if let Some(reason) = breaks_reason {
        if !description.is_empty() {
            description.push_str("\n\n");
        }
        description.push_str(&format!(
            "It removes {} that other files still use: {reason}",
            impact::defines(&r.path)
        ));
    }
    let author = trailer_identity(state, r.author_id, &r.author).await?;
    let reviewer =
        trailer_identity(state, reviewer_id, r.reviewer.as_deref().unwrap_or("")).await?;
    let message = commit_message(
        &r.title,
        &description,
        &r.path,
        &format!("{}/#request={id}", state.base_url),
        trailer("Co-authored-by", &author),
        trailer("Reviewed-by", &reviewer),
    );
    let outcome = repo
        .commit_file(rel, expected.as_deref(), &bytes, &message)
        .await;
    let pool = &state.store.pool;
    match outcome {
        Ok(done) => {
            let mut note = done.commit.clone();
            if let Some(Err(e)) = &done.pushed {
                note.push_str(&format!("\nNot pushed: {e}"));
                tracing::error!("{}: push after {} failed: {e}", repo.name, done.commit);
                audit::record(
                    pool,
                    Some(user),
                    "push_failed",
                    Some(&r.path),
                    serde_json::json!({ "request": id, "commit": done.commit, "error": e }),
                )
                .await;
            }
            let mut tx = pool.begin().await?;
            sqlx::query(
                "UPDATE review_request SET state = 'committed', commit_hash = ?, copy_id = NULL,
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ?",
            )
            .bind(&done.commit)
            .bind(id)
            .execute(&mut *tx)
            .await?;
            // The copy is done with: its versions and overlay go with it.
            if let Some(copy) = r.copy_id {
                sqlx::query("DELETE FROM copy WHERE id = ?")
                    .bind(copy)
                    .execute(&mut *tx)
                    .await?;
            }
            add_event(&mut tx, id, user, "commit", &note, s.version).await?;
            tx.commit().await?;
            audit::record(
                pool,
                Some(user),
                "request_committed",
                Some(&r.path),
                serde_json::json!({
                    "request": id,
                    "commit": done.commit,
                    "copy": r.copy_id,
                    "pushed": done.pushed.as_ref().map(|p| p.is_ok()),
                }),
            )
            .await;
        }
        Err(CommitError::Stale) => {
            let mut tx = pool.begin().await?;
            sqlx::query(
                "UPDATE review_request SET state = 'changes_requested',
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ? AND state = 'approved'",
            )
            .bind(id)
            .execute(&mut *tx)
            .await?;
            if let Some(copy) = r.copy_id {
                sqlx::query("UPDATE copy SET state = 'open' WHERE id = ? AND state = 'in_review'")
                    .bind(copy)
                    .execute(&mut *tx)
                    .await?;
            }
            add_event(
                &mut tx,
                id,
                user,
                "commit_failed",
                "The file has changed in git since the copy was started, so nothing was committed. Bring the changes into the copy and submit it again.",
                s.version,
            )
            .await?;
            tx.commit().await?;
            audit::record(
                pool,
                Some(user),
                "commit_failed",
                Some(&r.path),
                serde_json::json!({ "request": id, "reason": "stale" }),
            )
            .await;
        }
        Err(e) => {
            let (reason, text) = match &e {
                CommitError::LocalChanges => (
                    "local_changes".to_string(),
                    format!(
                        "Nothing was committed: {} has changes in cfedit's working clone that are not committed. An administrator must deal with them, then commit the request again.",
                        r.path
                    ),
                ),
                CommitError::Git(g) => (
                    g.to_string(),
                    "Nothing was committed: git failed (see the server's log). Try again, or ask an administrator.".to_string(),
                ),
                CommitError::Stale => unreachable!(),
            };
            tracing::error!("committing request {id} ({}): {reason}", r.path);
            let mut tx = pool.begin().await?;
            add_event(&mut tx, id, user, "commit_failed", &text, s.version).await?;
            tx.commit().await?;
            touch(state, id).await?;
            audit::record(
                pool,
                Some(user),
                "commit_failed",
                Some(&r.path),
                serde_json::json!({ "request": id, "reason": reason }),
            )
            .await;
        }
    }
    Ok(())
}
