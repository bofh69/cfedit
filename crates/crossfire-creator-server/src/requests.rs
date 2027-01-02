//! Review requests: a proposal to commit the current versions of one or
//! more of a user's private copies to their paths, together. Reviewers see
//! each file's changes against its copy's origin, the checks of the
//! versions, and a thread of comments; one approval from someone other
//! than the author is enough.
//!
//! Who sees a request: its author, administrators, and users with `review`
//! on all its paths. Opening one needs `submit` on each path.
//!
//! While a request is submitted the copies stay open: the request follows
//! their current versions, and an approval names the versions the
//! reviewer looked at, so a save in between makes the approval fail
//! instead of approving something unseen. Until it is approved, the author
//! may add copies to it and take files out of it. An approved request
//! locks its copies until it is committed or withdrawn. Approval is
//! refused while a version has errors in its checks, or while a file has
//! changed in git since its copy's origin.
//!
//! An approval commits the approved versions to the checked-out branches
//! at once: one commit per repository (and a push, where the repository
//! says so). Then the copies are deleted; the request keeps the record.
//! When a commit fails the request stays approved and says why in its
//! thread, and a reviewer or an administrator can try again, which commits
//! what was not committed yet; when a file changed in git before anything
//! was committed, it goes back to the author.
//!
//! A request that changes an `.arc`, `.trs` or `.face` file has the arch
//! impact check ([`crate::impact`]), over all its files together:
//! approving one that removes what files still use needs the reviewer's
//! reason, which goes into the commit message.

use crate::access::{Access, Permission};
use crate::api::{ApiError, ApiResult, SharedState, resolve};
use crate::audit;
use crate::auth::CurrentUser;
use crate::impact::{self, Affected, Limits, Own, Scan};
use crate::repo::{CommitError, FileChange, GitError, HistoryEntry};
use crate::store::BeginWrite;
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use cf_formats::check::{Level, Problem};
use serde::{Deserialize, Serialize};

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/requests", post(submit).get(list))
        .route("/requests/{id}", get(show))
        .route("/requests/{id}/files", post(add_file))
        .route("/requests/{id}/files/{position}", delete(remove_file))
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
        .route("/copies/{id}/impact", get(copy_impact))
}

/// The states in which a request is still open.
const OPEN: [&str; 3] = ["submitted", "changes_requested", "approved"];

/// Longest title and comment.
const MAX_TITLE: usize = 200;
const MAX_TEXT: usize = 20_000;

/// The most files in one request.
const MAX_FILES: usize = 100;

/// Files that use affected arches, listed per batch of the impact check.
const IMPACT_BATCH: usize = 50;

/// Newer commits to the file listed on a request.
const MAX_NEWER: usize = 20;

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct RequestRow {
    pub id: i64,
    pub author_id: Option<i64>,
    pub author: String,
    /// The first file's path.
    pub path: String,
    pub title: String,
    pub description: String,
    pub state: String,
    pub reviewer: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// How many files it has.
    pub files: i64,
}

/// `SELECT` of a [`RequestRow`], followed by the rest of the query.
macro_rules! select_request {
    ($rest:literal) => {
        concat!(
            "SELECT id, author_id, author, path, title, description, state, reviewer,
                 created_at, updated_at,
                 (SELECT COUNT(*) FROM request_file f WHERE f.request_id = review_request.id)
                     AS files
             FROM review_request ",
            $rest
        )
    };
}

/// A file of a request.
#[derive(Debug, Clone, sqlx::FromRow)]
struct FileRow {
    position: i64,
    copy_id: Option<i64>,
    path: String,
    origin_commit: Option<String>,
    version: Option<i64>,
    blob_sha256: Option<String>,
    commit_hash: Option<String>,
    /// The path the copy was moved from: committing deletes it.
    moved_from: Option<String>,
}

impl FileRow {
    /// The path of the file the copy started from.
    fn origin_path(&self) -> &str {
        self.moved_from.as_deref().unwrap_or(&self.path)
    }
}

async fn files_of(state: &SharedState, id: i64) -> ApiResult<Vec<FileRow>> {
    Ok(sqlx::query_as(
        "SELECT position, copy_id, path, origin_commit, version, blob_sha256, commit_hash,
             moved_from
         FROM request_file WHERE request_id = ? ORDER BY position",
    )
    .bind(id)
    .fetch_all(&state.store.pool)
    .await?)
}

fn not_found() -> ApiError {
    ApiError::not_found("no such request")
}

fn is_open(state: &str) -> bool {
    OPEN.contains(&state)
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// What the user asking may do with a request.
struct Rights {
    mine: bool,
    /// `review` on every path, and not the author.
    review: bool,
}

fn rights(user: &CurrentUser, access: &Access, r: &RequestRow, paths: &[&str]) -> Option<Rights> {
    let mine = r.author_id == Some(user.id);
    let review = !mine
        && !paths.is_empty()
        && paths
            .iter()
            .all(|p| access.can(p, Permission::Read) && access.can(p, Permission::Review));
    (mine || review || user.is_admin).then_some(Rights { mine, review })
}

/// A request the user may see, with its files and what the user may do,
/// or 404.
async fn load(
    state: &SharedState,
    user: &CurrentUser,
    id: i64,
) -> ApiResult<(RequestRow, Vec<FileRow>, Rights)> {
    let r: RequestRow = sqlx::query_as(select_request!("WHERE id = ?"))
        .bind(id)
        .fetch_optional(&state.store.pool)
        .await?
        .ok_or_else(not_found)?;
    let files = files_of(state, id).await?;
    let access = user.access(state).await?;
    // A moved file deletes the one it came from: reviewing it needs both.
    let paths: Vec<&str> = files
        .iter()
        .flat_map(|f| [f.path.as_str(), f.origin_path()])
        .collect();
    let rights = rights(user, &access, &r, &paths).ok_or_else(not_found)?;
    Ok((r, files, rights))
}

/// What the request proposes for a file: the copy's current version while
/// the request is open and not yet approved, else the version kept with
/// it.
struct Shown {
    origin_commit: Option<String>,
    version: Option<i64>,
    blob: Option<String>,
}

async fn shown(state: &SharedState, request_state: &str, f: &FileRow) -> ApiResult<Shown> {
    let kept = || Shown {
        origin_commit: f.origin_commit.clone(),
        version: f.version,
        blob: f.blob_sha256.clone(),
    };
    let Some(copy) = f.copy_id else {
        return Ok(kept());
    };
    let origin: Option<Option<String>> =
        sqlx::query_scalar("SELECT origin_commit FROM copy WHERE id = ?")
            .bind(copy)
            .fetch_optional(&state.store.pool)
            .await?;
    let Some(origin_commit) = origin else {
        return Ok(kept());
    };
    let follows = matches!(request_state, "submitted" | "changes_requested");
    if !follows {
        // The copy's origin moves when its author brings in changes from
        // git; the live one wins while the copy exists.
        return Ok(Shown {
            origin_commit,
            ..kept()
        });
    }
    let Some(v) = crate::copies::current_version(state, copy).await? else {
        return Ok(kept());
    };
    Ok(Shown {
        origin_commit,
        version: Some(v.number),
        blob: Some(v.blob_sha256),
    })
}

async fn shown_all(
    state: &SharedState,
    r: &RequestRow,
    files: &[FileRow],
) -> ApiResult<Vec<Shown>> {
    let mut out = Vec::with_capacity(files.len());
    for f in files {
        out.push(shown(state, &r.state, f).await?);
    }
    Ok(out)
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
/// For a moved file, also whether a file now exists at its new path.
async fn stale(state: &SharedState, f: &FileRow, origin: Option<&str>) -> ApiResult<bool> {
    let (repo, rel) = resolve(state, f.origin_path())?;
    let now = repo.blob_id("HEAD", rel).await?;
    let then = match origin {
        Some(c) => repo.blob_id(c, rel).await?,
        None => None,
    };
    if now != then {
        return Ok(true);
    }
    if f.moved_from.is_some() {
        let (repo, rel) = resolve(state, &f.path)?;
        return Ok(repo.blob_id("HEAD", rel).await?.is_some());
    }
    Ok(false)
}

/// The checks of a proposed version, asked as its author would: their
/// other open copies count as existing.
async fn problems(state: &SharedState, r: &RequestRow, f: &FileRow, bytes: &[u8]) -> Vec<Problem> {
    crate::validate::check(
        state,
        r.author_id.unwrap_or(0),
        f.copy_id.unwrap_or(0),
        &f.path,
        bytes,
    )
    .await
}

/// The request's files as proposed, for the impact check.
struct Proposed {
    path: String,
    text: String,
}

/// For a request that changes an `.arc`, `.trs` or `.face` file: what its
/// files together remove or change, and each file's proposed text. `None`
/// when it has no such file.
async fn arch_change(
    state: &SharedState,
    files: &[FileRow],
    shown: &[Shown],
) -> ApiResult<Option<(Vec<Affected>, Vec<Proposed>)>> {
    if !files.iter().any(|f| impact::checks(&f.path)) {
        return Ok(None);
    }
    let mut olds = Vec::new();
    let mut proposed = Vec::new();
    for (f, s) in files.iter().zip(shown) {
        let old = old_bytes(state, f.origin_path(), s.origin_commit.as_deref())
            .await?
            .map(|b| String::from_utf8_lossy(&b).into_owned());
        olds.push(old);
        proposed.push(Proposed {
            path: f.path.clone(),
            text: String::from_utf8_lossy(&new_bytes(state, s).await?).into_owned(),
        });
    }
    let all: Vec<(&str, Option<&str>, &str)> = proposed
        .iter()
        .zip(&olds)
        .map(|(p, o)| (p.path.as_str(), o.as_deref(), p.text.as_str()))
        .collect();
    let Some(mut affected) = impact::affected_all(&all) else {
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
    Ok(Some((affected, proposed)))
}

fn owns(proposed: &[Proposed]) -> Vec<Own<'_>> {
    proposed
        .iter()
        .map(|p| Own {
            path: &p.path,
            text: &p.text,
        })
        .collect()
}

fn copies(files: &[FileRow]) -> Vec<i64> {
    files.iter().filter_map(|f| f.copy_id).collect()
}

/// What the request's checked files define, for messages: "arches",
/// "treasure lists", or several of them.
fn defines(files: &[FileRow]) -> String {
    let mut kinds: Vec<&str> = Vec::new();
    for f in files.iter().filter(|f| impact::checks(&f.path)) {
        let d = impact::defines(&f.path);
        if !kinds.contains(&d) {
            kinds.push(d);
        }
    }
    kinds.join(" and ")
}

/// How many files and copies use what the change removes, readable by
/// the reviewer or not.
async fn breaking(
    state: &SharedState,
    files: &[FileRow],
    affected: &[Affected],
    proposed: &[Proposed],
) -> ApiResult<usize> {
    let removed: Vec<Affected> = affected.iter().filter(|a| a.breaks()).cloned().collect();
    if removed.is_empty() {
        return Ok(0);
    }
    let mut all = Scan::default();
    impact::scan(state, &removed, &owns(proposed), &mut all, None).await?;
    let in_copies = impact::in_copies(state, &removed, &copies(files)).await?;
    Ok(all.rows.len() + in_copies.breaks)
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
    let (r, files, _) = load(&state, &user, id).await?;
    let shown = shown_all(&state, &r, &files).await?;
    impact_of(&state, &user, &files, &shown, Kept::Request(id), &q).await
}

/// Where a scan is kept: with its request, or for a set of copies.
enum Kept {
    Request(i64),
    Copies(String),
}

impl Kept {
    async fn load(&self, pool: &sqlx::SqlitePool) -> sqlx::Result<Option<(String, String)>> {
        match self {
            Kept::Request(id) => {
                sqlx::query_as("SELECT key, scan FROM impact_scan WHERE request_id = ?")
                    .bind(id)
                    .fetch_optional(pool)
                    .await
            }
            Kept::Copies(c) => {
                sqlx::query_as("SELECT key, scan FROM copy_impact_scan WHERE copies = ?")
                    .bind(c)
                    .fetch_optional(pool)
                    .await
            }
        }
    }

    async fn save(&self, pool: &sqlx::SqlitePool, key: &str, scan: &str) -> sqlx::Result<()> {
        match self {
            Kept::Request(id) => sqlx::query(
                "INSERT INTO impact_scan (request_id, key, scan) VALUES (?, ?, ?)
                 ON CONFLICT (request_id) DO UPDATE SET key = excluded.key, scan = excluded.scan,
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
            )
            .bind(id),
            Kept::Copies(c) => sqlx::query(
                "INSERT INTO copy_impact_scan (copies, key, scan) VALUES (?, ?, ?)
                 ON CONFLICT (copies) DO UPDATE SET key = excluded.key, scan = excluded.scan,
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
            )
            .bind(c),
        }
        .bind(key)
        .bind(scan)
        .execute(pool)
        .await
        .map(|_| ())
    }
}

/// Deletes the impact scans of copies not looked at for a week.
pub async fn purge_copy_scans(pool: &sqlx::SqlitePool) -> sqlx::Result<u64> {
    Ok(sqlx::query(
        "DELETE FROM copy_impact_scan
         WHERE updated_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')",
    )
    .execute(pool)
    .await?
    .rows_affected())
}

/// The arch impact check of some files at the versions shown.
async fn impact_of(
    state: &SharedState,
    user: &CurrentUser,
    files: &[FileRow],
    shown: &[Shown],
    kept: Kept,
    q: &ImpactQuery,
) -> ApiResult<Json<Impact>> {
    let Some((affected, proposed)) = arch_change(state, files, shown).await? else {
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
    // What the scan read: the versions proposed, and every repository head.
    let blobs: Vec<&str> = shown
        .iter()
        .map(|s| s.blob.as_deref().unwrap_or(""))
        .collect();
    let key = format!("{} {}", blobs.join(","), impact::heads(state).await?);
    let saved = kept.load(&state.store.pool).await?;
    let restored = saved
        .filter(|(k, _)| *k == key && !q.restart)
        .and_then(|(_, scan)| serde_json::from_str::<Scan>(&scan).ok());
    let fresh = restored.is_none();
    let mut scan = restored.unwrap_or_else(Scan::started);
    if fresh || ((q.more || q.all) && scan.next.is_some()) {
        let limits = Limits {
            rows: if q.all { usize::MAX } else { IMPACT_BATCH },
            time: std::time::Duration::from_secs(if q.all { 60 } else { 3 }),
        };
        impact::scan(state, &affected, &owns(&proposed), &mut scan, Some(limits)).await?;
        if fresh {
            scan.copies = impact::in_copies(state, &affected, &copies(files)).await?;
            scan.breaking = breaking(state, files, &affected, &proposed).await?;
        }
        let text = serde_json::to_string(&scan)
            .map_err(|e| ApiError::internal("saving the impact scan", e))?;
        kept.save(&state.store.pool, &key, &text).await?;
    }
    let access = user.access(state).await?;
    Ok(Json(Impact {
        affected,
        scan: Some(scan.shown(&access).since(q.scan.as_deref(), q.known)),
    }))
}

#[derive(Deserialize)]
struct CopyImpactQuery {
    /// Other copies of the user's that go with it, as `2,3`.
    #[serde(default)]
    with: Option<String>,
}

/// The arch impact check of the user's copies as they are now, before
/// they commit them without review.
async fn copy_impact(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(cq): Query<CopyImpactQuery>,
    Query(q): Query<ImpactQuery>,
) -> ApiResult<Json<Impact>> {
    let mut ids = vec![id];
    for c in cq
        .with
        .as_deref()
        .unwrap_or("")
        .split(',')
        .filter(|c| !c.is_empty())
    {
        let c: i64 = c
            .trim()
            .parse()
            .map_err(|_| ApiError::bad_request("with is a list of copy ids"))?;
        if !ids.contains(&c) {
            ids.push(c);
        }
    }
    if ids.len() > MAX_FILES {
        return Err(ApiError::bad_request(format!("{MAX_FILES} files at most")));
    }
    let mut files = Vec::new();
    let mut shown = Vec::new();
    for (position, c) in ids.iter().enumerate() {
        let row: Option<(i64, String, Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT owner_id, path, origin_commit, moved_from FROM copy WHERE id = ?",
        )
        .bind(c)
        .fetch_optional(&state.store.pool)
        .await?;
        let Some((_, path, origin, moved_from)) = row.filter(|r| r.0 == user.id) else {
            return Err(ApiError::not_found("no such copy"));
        };
        user.require(&state, &path, Permission::Read).await?;
        let current = crate::copies::current_version(&state, *c)
            .await?
            .ok_or_else(|| ApiError::not_found("no such copy"))?;
        files.push(FileRow {
            position: position as i64,
            copy_id: Some(*c),
            path,
            origin_commit: origin.clone(),
            version: Some(current.number),
            blob_sha256: Some(current.blob_sha256.clone()),
            commit_hash: None,
            moved_from,
        });
        shown.push(Shown {
            origin_commit: origin,
            version: Some(current.number),
            blob: Some(current.blob_sha256),
        });
    }
    let mut sorted = ids.clone();
    sorted.sort_unstable();
    let kept = Kept::Copies(
        sorted
            .iter()
            .map(i64::to_string)
            .collect::<Vec<_>>()
            .join(","),
    );
    impact_of(&state, &user, &files, &shown, kept, &q).await
}

/// Why the request cannot be approved now, if anything stops it.
async fn blockers(
    state: &SharedState,
    r: &RequestRow,
    files: &[FileRow],
    shown: &[Shown],
    problems: &[Vec<Problem>],
) -> ApiResult<Vec<String>> {
    let mut out = Vec::new();
    if r.state != "submitted" {
        return Ok(out);
    }
    let many = files.len() > 1;
    for ((f, s), p) in files.iter().zip(shown).zip(problems) {
        let errors = p.iter().filter(|p| p.level == Level::Error).count();
        if errors > 0 {
            let version = s.version.unwrap_or_default();
            out.push(if many {
                format!(
                    "The checks found {} in {} (version {version}).",
                    plural(errors, "error", "errors"),
                    f.path
                )
            } else {
                format!(
                    "The checks found {} in version {version}.",
                    plural(errors, "error", "errors")
                )
            });
        }
        if f.commit_hash.is_none() && stale(state, f, s.origin_commit.as_deref()).await? {
            out.push(if many {
                format!(
                    "{} has changed in git since its copy was started: the author must bring in those changes first.",
                    f.path
                )
            } else {
                "The file has changed in git since the copy was started: the author must bring in those changes first."
                    .into()
            });
        }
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

/// The version an event is about: the file's, for a request of one file.
fn event_version(shown: &[Shown]) -> Option<i64> {
    match shown {
        [s] => s.version,
        _ => None,
    }
}

/// Keeps what the request shows of each file with it (when its state
/// changes), and whether it is still open.
async fn snapshot(
    tx: &mut sqlx::SqliteConnection,
    id: i64,
    files: &[FileRow],
    shown: &[Shown],
    open: bool,
) -> ApiResult<()> {
    for (f, s) in files.iter().zip(shown) {
        sqlx::query(
            "UPDATE request_file SET version = ?, blob_sha256 = ?, origin_commit = ?, open = ?
             WHERE request_id = ? AND position = ?",
        )
        .bind(s.version)
        .bind(&s.blob)
        .bind(&s.origin_commit)
        .bind(open)
        .bind(id)
        .bind(f.position)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// Sets the request's copies from one state to another.
async fn set_copies(
    tx: &mut sqlx::SqliteConnection,
    files: &[FileRow],
    from: &str,
    to: &str,
) -> ApiResult<()> {
    for copy in copies(files) {
        sqlx::query("UPDATE copy SET state = ? WHERE id = ? AND state = ?")
            .bind(to)
            .bind(copy)
            .bind(from)
            .execute(&mut *tx)
            .await?;
    }
    Ok(())
}

fn clean_text(text: Option<String>, what: &str) -> ApiResult<String> {
    let text = text.unwrap_or_default().trim().to_string();
    if text.len() > MAX_TEXT {
        return Err(ApiError::bad_request(format!("the {what} is too long")));
    }
    Ok(text)
}

/// A copy of the user's ready to go into a request: its path, origin and
/// current version.
struct Ready {
    copy: i64,
    path: String,
    origin: Option<String>,
    moved_from: Option<String>,
    version: i64,
    blob: String,
}

/// Checks that the copy is the user's, open, in no open request, may be
/// submitted, and differs from git.
async fn ready(
    state: &SharedState,
    user: &CurrentUser,
    copy: i64,
    alone: bool,
) -> ApiResult<Result<Ready, Response>> {
    #[derive(sqlx::FromRow)]
    struct CopyRow {
        owner_id: i64,
        path: String,
        origin_commit: Option<String>,
        state: String,
        moved_from: Option<String>,
    }
    let row: Option<CopyRow> = sqlx::query_as(
        "SELECT owner_id, path, origin_commit, state, moved_from FROM copy WHERE id = ?",
    )
    .bind(copy)
    .fetch_optional(&state.store.pool)
    .await?;
    let Some(CopyRow {
        path,
        origin_commit: origin,
        state: copy_state,
        moved_from,
        ..
    }) = row.filter(|r| r.owner_id == user.id)
    else {
        return Err(ApiError::not_found("no such copy"));
    };
    user.require(state, &path, Permission::Submit).await?;
    if let Some(from) = &moved_from {
        user.require(state, from, Permission::Submit).await?;
    }
    if copy_state != "open" {
        return Err(ApiError::conflict(format!(
            "the copy of {path} is not open"
        )));
    }
    if let Some((id, _)) = open_for_copy(&state.store.pool, copy).await? {
        let error = if alone {
            "this copy already has an open request".to_string()
        } else {
            format!("the copy of {path} already has an open request")
        };
        return Ok(Err((
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": error, "request_id": id })),
        )
            .into_response()));
    }
    let current = crate::copies::current_version(state, copy)
        .await?
        .ok_or_else(|| ApiError::not_found("no such copy"))?;
    let bytes = state.store.get_blob(&current.blob_sha256).await?;
    let origin_path = moved_from.as_deref().unwrap_or(&path);
    // A moved file changes even with the same content.
    if moved_from.is_none()
        && let Some(old) = old_bytes(state, origin_path, origin.as_deref()).await?
        && old == bytes
    {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            if alone {
                "the copy is the same as the file in git: there is nothing to review".to_string()
            } else {
                format!(
                    "the copy of {path} is the same as the file in git: there is nothing to review"
                )
            },
        ));
    }
    Ok(Ok(Ready {
        copy,
        path,
        origin,
        moved_from,
        version: current.number,
        blob: current.blob_sha256,
    }))
}

async fn insert_file(
    tx: &mut sqlx::SqliteConnection,
    id: i64,
    position: i64,
    c: &Ready,
) -> ApiResult<()> {
    let done = sqlx::query(
        "INSERT INTO request_file (request_id, position, copy_id, path, origin_commit,
             version, blob_sha256, moved_from)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(position)
    .bind(c.copy)
    .bind(&c.path)
    .bind(&c.origin)
    .bind(c.version)
    .bind(&c.blob)
    .bind(&c.moved_from)
    .execute(&mut *tx)
    .await;
    match done {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            Err(ApiError::conflict(format!(
                "{} is in the request already, or in another open one",
                c.path
            )))
        }
        r => {
            r?;
            Ok(())
        }
    }
}

#[derive(Deserialize)]
struct SubmitRequest {
    /// The copy, for a request of one file …
    copy_id: Option<i64>,
    /// … or the copies, in the order they are shown and committed.
    #[serde(default)]
    copy_ids: Vec<i64>,
    title: Option<String>,
    description: Option<String>,
    /// Commit at once, without review: for files where review is optional
    /// and the user has `commit`. The request is kept as the record.
    #[serde(default)]
    direct: bool,
    /// With `direct`: the versions the user looked at, one per copy.
    #[serde(default)]
    versions: Option<Vec<i64>>,
    /// With `direct`: why to commit a change that removes arches other
    /// files still use.
    #[serde(default)]
    breaks_reason: Option<String>,
}

/// Opens a request for some of the user's copies, or (`direct`) commits
/// them at once.
async fn submit(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<SubmitRequest>,
) -> ApiResult<Response> {
    let mut ids = req.copy_ids;
    if let Some(c) = req.copy_id {
        ids.insert(0, c);
    }
    if ids.is_empty() {
        return Err(ApiError::bad_request("name the copies to submit"));
    }
    if ids.len() > MAX_FILES {
        return Err(ApiError::bad_request(format!(
            "a request has {MAX_FILES} files at most"
        )));
    }
    let mut seen = std::collections::HashSet::new();
    if !ids.iter().all(|c| seen.insert(*c)) {
        return Err(ApiError::bad_request("a copy is named twice"));
    }
    let alone = ids.len() == 1;
    let mut ready_copies = Vec::new();
    for c in &ids {
        match ready(&state, &user, *c, alone).await? {
            Ok(r) => ready_copies.push(r),
            Err(response) => return Ok(response),
        }
    }
    let first = &ready_copies[0];
    let title = req.title.unwrap_or_default().trim().to_string();
    let title = if title.is_empty() {
        let verb = if first.origin.is_some() {
            "Change"
        } else {
            "Add"
        };
        match ready_copies.len() {
            1 => format!("{verb} {}", first.path),
            n => format!(
                "{verb} {} and {}",
                first.path,
                plural(n - 1, "other file", "other files")
            ),
        }
    } else {
        title
    };
    if title.len() > MAX_TITLE {
        return Err(ApiError::bad_request("the title is too long"));
    }
    let description = clean_text(req.description, "description")?;
    if req.direct {
        let now: Vec<i64> = ready_copies.iter().map(|c| c.version).collect();
        if req.versions.as_ref() != Some(&now) {
            return Err(ApiError::conflict(
                "the copies have been saved since you looked at them; look again first",
            ));
        }
        let patterns = optional_patterns(&state.store.pool).await?;
        for c in &ready_copies {
            let from = c.moved_from.as_deref().unwrap_or(&c.path);
            user.require(&state, &c.path, Permission::Commit).await?;
            user.require(&state, from, Permission::Commit).await?;
            let bytes = state.store.get_blob(&c.blob).await?;
            let old = old_bytes(&state, from, c.origin.as_deref()).await?;
            let mut contents: Vec<&[u8]> = vec![&bytes];
            contents.extend(old.as_deref());
            if !review_optional(&patterns, &c.path, &contents)
                || !review_optional(&patterns, from, &contents)
            {
                return Err(ApiError::forbidden(format!(
                    "{} needs a review before it is committed",
                    c.path
                )));
            }
        }
    }

    let mut tx = state.store.pool.begin_write().await?;
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO review_request (author_id, author, path, title, description)
         VALUES (?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(user.id)
    .bind(&user.display_name)
    .bind(&first.path)
    .bind(&title)
    .bind(&description)
    .fetch_one(&mut *tx)
    .await?;
    for (position, c) in ready_copies.iter().enumerate() {
        insert_file(&mut tx, id, position as i64, c).await?;
    }
    let version = alone.then_some(first.version);
    add_event(&mut tx, id, &user, "submit", "", version).await?;
    tx.commit().await?;
    if req.direct {
        return commit_directly(&state, &user, id, req.breaks_reason).await;
    }
    audit::record(
        &state.store.pool,
        Some(&user),
        "request_submitted",
        Some(&first.path),
        serde_json::json!({
            "request": id,
            "copies": ids,
            "versions": ready_copies.iter().map(|c| c.version).collect::<Vec<_>>(),
        }),
    )
    .await;
    crate::notify::event(&state, id, &user, "submit", &description).await;
    let detail = detail(&state, &user, id).await?;
    Ok((StatusCode::CREATED, Json(detail)).into_response())
}

/// Commits a request just made with `direct`: approved by its author when
/// the checks allow it, else taken away again.
async fn commit_directly(
    state: &SharedState,
    user: &CurrentUser,
    id: i64,
    breaks_reason: Option<String>,
) -> ApiResult<Response> {
    let pool = &state.store.pool;
    let r: RequestRow = sqlx::query_as(select_request!("WHERE id = ?"))
        .bind(id)
        .fetch_one(pool)
        .await?;
    let files = files_of(state, id).await?;
    let shown = shown_all(state, &r, &files).await?;
    let gate = approval_gate(state, &r, &files, &shown, breaks_reason, "Committed").await;
    let (reason, note) = match gate {
        Ok(g) => g,
        Err(e) => {
            sqlx::query("DELETE FROM review_request WHERE id = ?")
                .bind(id)
                .execute(pool)
                .await?;
            return Err(e);
        }
    };
    let mut body = "Committed without review.".to_string();
    if let Some(note) = note {
        body = format!("{body}\n\n{note}");
    }
    let mut tx = pool.begin_write().await?;
    sqlx::query(
        "UPDATE review_request SET state = 'approved', breaks_reason = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?",
    )
    .bind(&reason)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    snapshot(&mut tx, id, &files, &shown, true).await?;
    set_copies(&mut tx, &files, "open", "in_review").await?;
    add_event(&mut tx, id, user, "approve", &body, event_version(&shown)).await?;
    tx.commit().await?;
    audit::record(
        pool,
        Some(user),
        "request_committed_directly",
        Some(&r.path),
        serde_json::json!({
            "request": id,
            "versions": shown.iter().map(|s| s.version).collect::<Vec<_>>(),
        }),
    )
    .await;
    commit_request(state, user, id).await?;
    let detail = detail(state, user, id).await?;
    Ok((StatusCode::CREATED, Json(detail)).into_response())
}

/// For a sync profile's overlay: the files of a request the user can see,
/// at the versions it shows, as (path, SHA-256 of the blob), while it is
/// open (once committed, they are in git). A moved file's old path comes
/// first, with no blob: it is gone.
pub async fn overlay_files(
    state: &SharedState,
    user: &CurrentUser,
    id: i64,
) -> ApiResult<Vec<(String, Option<String>)>> {
    let (r, files, _) = load(state, user, id).await?;
    if !is_open(&r.state) {
        return Ok(Vec::new());
    }
    let shown = shown_all(state, &r, &files).await?;
    let mut out = Vec::new();
    for (f, s) in files.iter().zip(&shown) {
        if let Some(from) = &f.moved_from {
            out.push((from.clone(), None));
        }
        if let Some(blob) = &s.blob {
            out.push((f.path.clone(), Some(blob.clone())));
        }
    }
    Ok(out)
}

/// The author may change which files a request has until it is approved.
fn may_change_files(r: &RequestRow, rights: &Rights) -> ApiResult<()> {
    if !rights.mine {
        return Err(ApiError::forbidden(
            "only the author can change a request's files",
        ));
    }
    if !matches!(r.state.as_str(), "submitted" | "changes_requested") {
        return Err(ApiError::conflict(format!(
            "the request is {}",
            r.state.replace('_', " ")
        )));
    }
    Ok(())
}

#[derive(Deserialize)]
struct AddFile {
    copy_id: i64,
}

/// Adds one of the author's copies to their request.
async fn add_file(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(req): Json<AddFile>,
) -> ApiResult<Response> {
    let (r, files, rights) = load(&state, &user, id).await?;
    may_change_files(&r, &rights)?;
    if files.len() >= MAX_FILES {
        return Err(ApiError::bad_request(format!(
            "a request has {MAX_FILES} files at most"
        )));
    }
    let c = match ready(&state, &user, req.copy_id, false).await? {
        Ok(c) => c,
        Err(response) => return Ok(response),
    };
    let position = files.last().map_or(0, |f| f.position + 1);
    let mut tx = state.store.pool.begin_write().await?;
    insert_file(&mut tx, id, position, &c).await?;
    add_event(
        &mut tx,
        id,
        &user,
        "comment",
        &format!("Added {}.", c.path),
        None,
    )
    .await?;
    sqlx::query(
        "UPDATE review_request SET updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "request_file_added",
        Some(&c.path),
        serde_json::json!({ "request": id, "copy": c.copy, "version": c.version }),
    )
    .await;
    crate::notify::event(&state, id, &user, "files", &format!("Added {}.", c.path)).await;
    Ok((StatusCode::CREATED, Json(detail(&state, &user, id).await?)).into_response())
}

/// Takes a file out of the author's request; the copy stays. The last
/// file cannot go: withdraw the request instead.
async fn remove_file(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path((id, position)): Path<(i64, i64)>,
) -> ApiResult<Response> {
    let (r, files, rights) = load(&state, &user, id).await?;
    may_change_files(&r, &rights)?;
    let f = files
        .iter()
        .find(|f| f.position == position)
        .ok_or_else(|| ApiError::not_found("no such file in the request"))?;
    if files.len() == 1 {
        return Err(ApiError::conflict(
            "a request needs a file: withdraw it instead",
        ));
    }
    let mut tx = state.store.pool.begin_write().await?;
    sqlx::query("DELETE FROM request_file WHERE request_id = ? AND position = ?")
        .bind(id)
        .bind(position)
        .execute(&mut *tx)
        .await?;
    // The request is listed by its first file.
    sqlx::query(
        "UPDATE review_request SET path = (SELECT path FROM request_file
             WHERE request_id = ? ORDER BY position LIMIT 1),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?",
    )
    .bind(id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    add_event(
        &mut tx,
        id,
        &user,
        "comment",
        &format!("Took out {}.", f.path),
        None,
    )
    .await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "request_file_removed",
        Some(&f.path),
        serde_json::json!({ "request": id, "copy": f.copy_id }),
    )
    .await;
    crate::notify::event(&state, id, &user, "files", &format!("Took out {}.", f.path)).await;
    Ok(Json(detail(&state, &user, id).await?).into_response())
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
        let paths: Vec<String> =
            sqlx::query_scalar("SELECT path FROM request_file WHERE request_id = ?")
                .bind(r.id)
                .fetch_all(&state.store.pool)
                .await?;
        let paths: Vec<&str> = paths.iter().map(String::as_str).collect();
        let Some(rights) = rights(&user, &access, &r, &paths) else {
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
    /// The file a comment is about.
    path: Option<String>,
    x: Option<i64>,
    y: Option<i64>,
    /// One object of the tile: its place among the tile's objects (0 at
    /// the bottom), and its arch.
    object: Option<i64>,
    arch: Option<String>,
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

/// A file of a request, as the request shows it.
#[derive(Serialize)]
struct FileDetail {
    /// Names the file in the request's other calls (`?file=`).
    position: i64,
    /// The copy, while it exists.
    copy_id: Option<i64>,
    path: String,
    /// The path the file is moved from (deleted there).
    #[serde(skip_serializing_if = "Option::is_none")]
    moved_from: Option<String>,
    /// The copy version the request shows (its current one while open).
    version: Option<i64>,
    origin: Option<Origin>,
    /// Commits to the file since the origin, newest first.
    newer_commits: Vec<HistoryEntry>,
    /// The file in git differs from the origin.
    stale: bool,
    /// The checks of the version shown.
    problems: Vec<Problem>,
    /// The commit that brought the file into git.
    commit_hash: Option<String>,
}

#[derive(Serialize)]
struct Detail {
    #[serde(flatten)]
    request: RequestRow,
    files: Vec<FileDetail>,
    mine: bool,
    /// The user may approve, request changes and reject (once nothing
    /// blocks the approval, for approving).
    can_review: bool,
    /// The user may add copies and take files out.
    can_change_files: bool,
    /// Why the request cannot be approved now.
    blockers: Vec<String>,
    /// The request is approved but not committed, and the user may try the
    /// commit again.
    can_commit: bool,
    comments: Vec<Comment>,
}

async fn detail(state: &SharedState, user: &CurrentUser, id: i64) -> ApiResult<Detail> {
    let (r, files, rights) = load(state, user, id).await?;
    let shown = shown_all(state, &r, &files).await?;
    let mut details = Vec::new();
    let mut all_problems = Vec::new();
    for (f, s) in files.iter().zip(&shown) {
        let (repo, rel) = resolve(state, f.origin_path())?;
        let origin = match &s.origin_commit {
            Some(c) => Some(Origin {
                commit: c.clone(),
                last_change: repo.last_change(c, rel).await.ok().flatten(),
            }),
            None => None,
        };
        let pending = is_open(&r.state) && f.commit_hash.is_none();
        let newer_commits = match &s.origin_commit {
            Some(c) if pending => repo
                .changes_since(c, rel, MAX_NEWER)
                .await
                .unwrap_or_default(),
            _ => Vec::new(),
        };
        let is_stale = pending && stale(state, f, s.origin_commit.as_deref()).await?;
        let problems = match &s.blob {
            Some(sha) => match state.store.get_blob(sha).await {
                Ok(bytes) => problems(state, &r, f, &bytes).await,
                Err(_) => Vec::new(),
            },
            None => Vec::new(),
        };
        all_problems.push(problems.clone());
        details.push(FileDetail {
            position: f.position,
            copy_id: f.copy_id,
            path: f.path.clone(),
            moved_from: f.moved_from.clone(),
            version: s.version,
            origin,
            newer_commits,
            stale: is_stale,
            problems,
            commit_hash: f.commit_hash.clone(),
        });
    }
    let blockers = blockers(state, &r, &files, &shown, &all_problems).await?;
    let mut comments: Vec<Comment> = sqlx::query_as(
        "SELECT id, parent_id, author, kind, body, path, x, y, object, arch, line, version,
             resolved, created_at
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
        files: details,
        mine: rights.mine,
        can_review: rights.review && r.state == "submitted",
        can_change_files: rights.mine
            && matches!(r.state.as_str(), "submitted" | "changes_requested"),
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

#[derive(Deserialize)]
struct FileQuery {
    /// The file's position (the first file without it).
    file: Option<i64>,
    /// `old` (the origin), `new` (the proposed version, the default) or
    /// `git` (the file in git now, which may have moved on since the
    /// origin).
    side: Option<String>,
    /// For the diff: `request` (origin → proposed version, the default) or
    /// `git` (origin → the file in git now: what changed in git meanwhile).
    of: Option<String>,
}

/// The file in git now (on its branch), if it is there.
async fn git_bytes(state: &SharedState, path: &str) -> ApiResult<Option<Vec<u8>>> {
    let (repo, rel) = resolve(state, path)?;
    match repo.content(rel, Some("HEAD")).await {
        Ok(b) => Ok(Some(b)),
        Err(GitError::NotFound) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// The request, the file asked for, and what the request shows of it.
async fn file_of(
    state: &SharedState,
    user: &CurrentUser,
    id: i64,
    file: Option<i64>,
) -> ApiResult<(RequestRow, FileRow, Shown)> {
    let (r, files, _) = load(state, user, id).await?;
    let f = match file {
        Some(p) => files.into_iter().find(|f| f.position == p),
        None => files.into_iter().next(),
    }
    .ok_or_else(|| ApiError::not_found("no such file in the request"))?;
    let s = shown(state, &r.state, &f).await?;
    Ok((r, f, s))
}

/// The changes the request proposes to a file, against its copy's origin;
/// or (`of=git`) those made in git since that origin.
async fn diff(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<FileQuery>,
) -> ApiResult<Response> {
    let (_, f, s) = file_of(&state, &user, id, q.file).await?;
    let new = match q.of.as_deref().unwrap_or("request") {
        "request" => Some(new_bytes(&state, &s).await?),
        "git" => git_bytes(&state, f.origin_path()).await?,
        _ => return Err(ApiError::bad_request("of is request or git")),
    };
    let old = old_bytes(&state, f.origin_path(), s.origin_commit.as_deref()).await?;
    let git_diff = match (&old, &new) {
        (Some(o), Some(n)) => Some(crate::repo::Repository::diff_bytes(o, n).await?),
        (Some(o), None) => Some(crate::repo::Repository::diff_bytes(o, b"").await?),
        _ => None,
    };
    let changes = crate::api::changes(old, new, git_diff).await?;
    Ok(Json(serde_json::json!({
        "path": f.path,
        "from": s.origin_commit,
        "version": s.version,
        "changes": changes,
    }))
    .into_response())
}

async fn side_bytes(
    state: &SharedState,
    user: &CurrentUser,
    id: i64,
    q: &FileQuery,
) -> ApiResult<(FileRow, Vec<u8>)> {
    let (_, f, s) = file_of(state, user, id, q.file).await?;
    let bytes = match q.side.as_deref().unwrap_or("new") {
        "new" => new_bytes(state, &s).await?,
        "old" => old_bytes(state, f.origin_path(), s.origin_commit.as_deref())
            .await?
            .ok_or_else(|| ApiError::not_found("a new file has no old side"))?,
        "git" => git_bytes(state, f.origin_path())
            .await?
            .ok_or_else(|| ApiError::not_found("the file is not in git"))?,
        _ => return Err(ApiError::bad_request("side is old, new or git")),
    };
    Ok((f, bytes))
}

async fn content(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<FileQuery>,
) -> ApiResult<Response> {
    let (f, bytes) = side_bytes(&state, &user, id, &q).await?;
    Ok(crate::copies::bytes_response(bytes, &f.path))
}

async fn map(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<FileQuery>,
) -> ApiResult<Response> {
    let (_, bytes) = side_bytes(&state, &user, id, &q).await?;
    crate::api::map_response(bytes)
}

#[derive(Deserialize)]
struct NewComment {
    body: String,
    parent_id: Option<i64>,
    /// The file it is about; needed with a place in a request of several
    /// files.
    path: Option<String>,
    x: Option<i64>,
    y: Option<i64>,
    /// One object of the tile at `x`, `y` in the version shown: its place
    /// among the tile's objects, 0 at the bottom.
    object: Option<i64>,
    line: Option<i64>,
}

/// The arch of the `object`th object (0 at the bottom) on tile `x`, `y` of
/// a map.
fn object_at(bytes: &[u8], x: i64, y: i64, object: i64) -> ApiResult<String> {
    let view = std::str::from_utf8(bytes)
        .ok()
        .and_then(|t| cf_formats::parse(t).ok().flatten())
        .as_ref()
        .and_then(cf_formats::map_view)
        .ok_or_else(|| ApiError::bad_request("objects can be commented on in maps only"))?;
    view.objects
        .into_iter()
        .filter(|o| o.x == x && o.y == y)
        .nth(usize::try_from(object).unwrap_or(usize::MAX))
        .map(|o| o.arch)
        .ok_or_else(|| ApiError::bad_request("no such object on that tile"))
}

/// Adds a comment, or a reply to one. Comments stay possible on closed
/// requests, as a record.
async fn comment(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(c): Json<NewComment>,
) -> ApiResult<Response> {
    let (r, files, _) = load(&state, &user, id).await?;
    let body = clean_text(Some(c.body), "comment")?;
    if body.is_empty() {
        return Err(ApiError::bad_request("the comment is empty"));
    }
    if c.x.is_some() != c.y.is_some() {
        return Err(ApiError::bad_request("give both x and y, or neither"));
    }
    if c.object.is_some() && c.x.is_none() {
        return Err(ApiError::bad_request("an object needs its tile's x and y"));
    }
    if [c.x, c.y, c.line, c.object]
        .into_iter()
        .flatten()
        .any(|n| n < 0)
        || c.line == Some(0)
    {
        return Err(ApiError::bad_request("invalid place"));
    }
    let placed = c.x.is_some() || c.line.is_some();
    let file = match (&c.path, files.as_slice()) {
        (Some(p), _) => Some(
            files
                .iter()
                .find(|f| &f.path == p)
                .ok_or_else(|| ApiError::bad_request("no such file in the request"))?,
        ),
        (None, [only]) if placed => Some(only),
        (None, _) if placed => {
            return Err(ApiError::bad_request("say which file the place is in"));
        }
        (None, _) => None,
    };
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
    let (version, arch) = match file {
        Some(f) => {
            let s = shown(&state, &r.state, f).await?;
            let arch = match (c.object, c.x, c.y) {
                (Some(o), Some(x), Some(y)) => {
                    Some(object_at(&new_bytes(&state, &s).await?, x, y, o)?)
                }
                _ => None,
            };
            (s.version, arch)
        }
        None => (event_version(&shown_all(&state, &r, &files).await?), None),
    };
    let cid: i64 = sqlx::query_scalar(
        "INSERT INTO review_comment (request_id, parent_id, author_id, author, body, path,
             x, y, object, arch, line, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(id)
    .bind(c.parent_id)
    .bind(user.id)
    .bind(&user.display_name)
    .bind(&body)
    .bind(file.map(|f| &f.path))
    .bind(c.x)
    .bind(c.y)
    .bind(c.object)
    .bind(&arch)
    .bind(c.line)
    .bind(version)
    .fetch_one(&state.store.pool)
    .await?;
    touch(&state, id).await?;
    crate::notify::event(&state, id, &user, "comment", &body).await;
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
    let (_, _, rights) = load(&state, &user, id).await?;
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
    /// The versions the reviewer looked at, one per file in order (or
    /// `version`, for a request of one file); an approval is refused when
    /// a copy has been saved since, or the files changed.
    #[serde(default)]
    versions: Option<Vec<i64>>,
    version: Option<i64>,
    /// Why to approve a change that removes arches files still use.
    #[serde(default)]
    breaks_reason: Option<String>,
}

/// What must hold to approve (or directly commit) a request's versions:
/// no errors in their checks, no file changed in git since its copy's
/// origin, and a reason when it removes arches other files still use.
/// Gives the reason, and a note on it for the thread (starting with
/// `verb`).
async fn approval_gate(
    state: &SharedState,
    r: &RequestRow,
    files: &[FileRow],
    shown: &[Shown],
    breaks_reason: Option<String>,
    verb: &str,
) -> ApiResult<(Option<String>, Option<String>)> {
    let mut all_problems = Vec::new();
    for (f, s) in files.iter().zip(shown) {
        let bytes = new_bytes(state, s).await?;
        all_problems.push(problems(state, r, f, &bytes).await);
    }
    let blockers = blockers(state, r, files, shown, &all_problems).await?;
    if !blockers.is_empty() {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            blockers.join(" "),
        ));
    }
    let Some((affected, proposed)) = arch_change(state, files, shown).await? else {
        return Ok((None, None));
    };
    let n = breaking(state, files, &affected, &proposed).await?;
    if n == 0 {
        return Ok((None, None));
    }
    let reason = clean_text(breaks_reason, "reason")?;
    if reason.is_empty() {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!(
                "It removes {} that {} still use{}: say why to {} it anyway.",
                defines(files),
                plural(n, "file", "files"),
                if n == 1 { "s" } else { "" },
                if verb == "Approved" {
                    "approve"
                } else {
                    "commit"
                },
            ),
        ));
    }
    let note = format!(
        "{verb} although it breaks {} that use{} {} it removes: {reason}",
        plural(n, "file", "files"),
        if n == 1 { "s" } else { "" },
        defines(files),
    );
    Ok((Some(reason), Some(note)))
}

/// Path patterns where review is optional.
pub async fn optional_patterns(pool: &sqlx::SqlitePool) -> sqlx::Result<Vec<String>> {
    sqlx::query_scalar("SELECT pattern FROM review_optional ORDER BY pattern")
        .fetch_all(pool)
        .await
}

/// Whether a file at `path` with these contents (the copy's, and the
/// file's in git) may be committed without review: its path matches an
/// optional pattern, and it is not a map (maps always need review).
pub fn review_optional(patterns: &[String], path: &str, contents: &[&[u8]]) -> bool {
    patterns.iter().any(|p| crate::access::matches(p, path))
        && !contents.iter().any(|b| {
            std::str::from_utf8(b)
                .ok()
                .and_then(|t| cf_formats::parse(t).ok().flatten())
                .is_some_and(|d| d.kind == cf_formats::FileKind::Map)
        })
}

/// Approves, asks for changes, or rejects.
async fn review(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(req): Json<Review>,
) -> ApiResult<Response> {
    let (r, files, rights) = load(&state, &user, id).await?;
    if rights.mine {
        return Err(ApiError::forbidden("you cannot review your own request"));
    }
    if !rights.review {
        return Err(ApiError::forbidden(format!(
            "you do not have review access to {}",
            if files.len() == 1 {
                r.path.clone()
            } else {
                "all of its files".into()
            }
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
    let shown = shown_all(&state, &r, &files).await?;
    let mut breaks_reason: Option<String> = None;
    let mut body = body;
    if req.action == Action::Approve {
        let seen = req.versions.or(req.version.map(|v| vec![v]));
        let now: Vec<Option<i64>> = shown.iter().map(|s| s.version).collect();
        let same = seen.is_some_and(|seen| {
            seen.len() == now.len() && seen.iter().zip(&now).all(|(a, b)| Some(*a) == *b)
        });
        if !same {
            return Err(ApiError::conflict(if files.len() == 1 {
                "the copy has been saved since you looked at it; look at the new version first"
            } else {
                "the files have changed since you looked at them; look at the new versions first"
            }));
        }
        let (reason, note) =
            approval_gate(&state, &r, &files, &shown, req.breaks_reason, "Approved").await?;
        if let Some(note) = note {
            body = if body.is_empty() {
                note
            } else {
                format!("{body}\n\n{note}")
            };
        }
        breaks_reason = reason;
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
    let mut tx = state.store.pool.begin_write().await?;
    // The state is checked again here: two reviewers at once.
    let done = sqlx::query(
        "UPDATE review_request SET state = ?, reviewer_id = ?, reviewer = ?, breaks_reason = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ? AND state = ?",
    )
    .bind(next)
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
    snapshot(&mut tx, id, &files, &shown, req.action != Action::Reject).await?;
    if req.action == Action::Approve {
        // Locked until they are committed, or the request is withdrawn.
        set_copies(&mut tx, &files, "open", "in_review").await?;
    }
    add_event(&mut tx, id, &user, kind, &body, event_version(&shown)).await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        event,
        Some(&r.path),
        serde_json::json!({
            "request": id,
            "versions": shown.iter().map(|s| s.version).collect::<Vec<_>>(),
        }),
    )
    .await;
    crate::notify::event(&state, id, &user, kind, &body).await;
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
/// can be withdrawn too, which opens the copies again.
async fn withdraw(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    note: Option<Json<Note>>,
) -> ApiResult<Response> {
    let (r, files, rights) = load(&state, &user, id).await?;
    if !rights.mine {
        return Err(ApiError::forbidden(
            "only the author can withdraw a request",
        ));
    }
    if !is_open(&r.state) {
        return Err(ApiError::conflict("the request is closed"));
    }
    let body = clean_text(note.unwrap_or_default().0.body, "comment")?;
    let shown = shown_all(&state, &r, &files).await?;
    let mut tx = state.store.pool.begin_write().await?;
    let done = sqlx::query(
        "UPDATE review_request SET state = 'withdrawn',
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ? AND state = ?",
    )
    .bind(id)
    .bind(&r.state)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::conflict(
            "the request changed meanwhile; reload it",
        ));
    }
    snapshot(&mut tx, id, &files, &shown, false).await?;
    set_copies(&mut tx, &files, "in_review", "open").await?;
    add_event(&mut tx, id, &user, "withdraw", &body, event_version(&shown)).await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "request_withdrawn",
        Some(&r.path),
        serde_json::json!({ "request": id }),
    )
    .await;
    crate::notify::event(&state, id, &user, "withdraw", &body).await;
    Ok(Json(detail(&state, &user, id).await?).into_response())
}

/// The author asks for review again after changes were requested.
async fn resubmit(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    note: Option<Json<Note>>,
) -> ApiResult<Response> {
    let (r, files, rights) = load(&state, &user, id).await?;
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
    for f in &files {
        user.require(&state, &f.path, Permission::Submit).await?;
    }
    let body = clean_text(note.unwrap_or_default().0.body, "comment")?;
    let shown = shown_all(&state, &r, &files).await?;
    let mut tx = state.store.pool.begin_write().await?;
    let done = sqlx::query(
        "UPDATE review_request SET state = 'submitted',
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ? AND state = 'changes_requested'",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::conflict(
            "the request changed meanwhile; reload it",
        ));
    }
    snapshot(&mut tx, id, &files, &shown, true).await?;
    add_event(&mut tx, id, &user, "resubmit", &body, event_version(&shown)).await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "request_resubmitted",
        Some(&r.path),
        serde_json::json!({
            "request": id,
            "versions": shown.iter().map(|s| s.version).collect::<Vec<_>>(),
        }),
    )
    .await;
    crate::notify::event(&state, id, &user, "resubmit", &body).await;
    Ok(Json(detail(&state, &user, id).await?).into_response())
}

/// The open request a copy is in, if any: its id and state.
pub async fn open_for_copy(
    pool: &sqlx::SqlitePool,
    copy: i64,
) -> sqlx::Result<Option<(i64, String)>> {
    sqlx::query_as(
        "SELECT r.id, r.state FROM request_file f JOIN review_request r ON r.id = f.request_id
         WHERE f.copy_id = ? AND f.open = 1",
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
    let (r, _, rights) = load(&state, &user, id).await?;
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

/// `a`, `a and b`, `a, b and c`.
fn and_list(items: &[&str]) -> String {
    match items {
        [] => String::new(),
        [one] => (*one).to_string(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

/// The commit message for a request: its title and description, the files
/// in this commit (and the request's others, in other repositories), a
/// link to the request, and who asked and who approved.
pub fn commit_message(
    title: &str,
    description: &str,
    paths: &[&str],
    elsewhere: &[&str],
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
    m.push_str(&format!("Changes {}.\n", and_list(paths)));
    if !elsewhere.is_empty() {
        m.push_str(&format!(
            "With {}, in another repository.\n",
            and_list(elsewhere)
        ));
    }
    if reviewer.is_empty() {
        m.push_str(&format!("Committed without review: {link}\n\n{author}\n"));
    } else {
        m.push_str(&format!("Review: {link}\n\n{author}\n{reviewer}\n"));
    }
    m
}

/// Commits an approved request's versions: one commit per repository, in
/// the order of the files. On success the request is committed and the
/// copies deleted; on failure the thread says why (and a file changed in
/// git before anything was committed sends the request back to the
/// author). A retry commits only what is not committed yet. Fails only on
/// database errors.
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
    let files = files_of(state, id).await?;
    let shown = shown_all(state, &r, &files).await?;
    let pool = &state.store.pool;

    // The files still to commit, by repository in the order they come.
    let mut groups: Vec<(&crate::repo::Repository, Vec<usize>)> = Vec::new();
    for (i, f) in files.iter().enumerate() {
        if f.commit_hash.is_some() {
            continue;
        }
        let (repo, _) = resolve(state, &f.path)?;
        match groups.iter_mut().find(|(r, _)| r.name == repo.name) {
            Some((_, v)) => v.push(i),
            None => groups.push((repo, vec![i])),
        }
    }
    let before = files.iter().filter(|f| f.commit_hash.is_some()).count();

    let (reviewer_id, breaks_reason): (Option<i64>, Option<String>) =
        sqlx::query_as("SELECT reviewer_id, breaks_reason FROM review_request WHERE id = ?")
            .bind(id)
            .fetch_one(pool)
            .await?;
    let mut description = r.description.trim().to_string();
    if let Some(reason) = breaks_reason {
        if !description.is_empty() {
            description.push_str("\n\n");
        }
        description.push_str(&format!(
            "It removes {} that other files still use: {reason}",
            defines(&files)
        ));
    }
    let author = trailer_identity(state, r.author_id, &r.author).await?;
    let reviewer =
        trailer_identity(state, reviewer_id, r.reviewer.as_deref().unwrap_or("")).await?;
    let link = format!("{}/#request={id}", state.base_url);

    let mut made: Vec<(String, String)> = Vec::new();
    let mut failure: Option<CommitError> = None;
    for (repo, idx) in &groups {
        // (path in the repository, expected blob, content or None to delete)
        let mut planned: Vec<(String, Option<String>, Option<Vec<u8>>)> = Vec::new();
        for &i in idx {
            let f = &files[i];
            let (_, origin_rel) = resolve(state, f.origin_path())?;
            let was = match &shown[i].origin_commit {
                Some(c) => repo.blob_id(c, origin_rel).await?,
                None => None,
            };
            let bytes = Some(new_bytes(state, &shown[i]).await?);
            if f.moved_from.is_some() {
                // Added at the new path, which must still be free, and
                // deleted where it was.
                let (_, rel) = resolve(state, &f.path)?;
                planned.push((rel.to_string(), None, bytes));
                planned.push((origin_rel.to_string(), was, None));
            } else {
                planned.push((origin_rel.to_string(), was, bytes));
            }
        }
        let changes: Vec<FileChange> = planned
            .iter()
            .map(|(rel, expected, bytes)| FileChange {
                rel,
                expected: expected.as_deref(),
                bytes: bytes.as_deref(),
            })
            .collect();
        let paths: Vec<&str> = idx.iter().map(|&i| files[i].path.as_str()).collect();
        let elsewhere: Vec<&str> = files
            .iter()
            .filter(|f| !paths.contains(&f.path.as_str()))
            .filter(|f| resolve(state, &f.path).is_ok_and(|(r, _)| r.name != repo.name))
            .map(|f| f.path.as_str())
            .collect();
        let described: Vec<String> = idx
            .iter()
            .map(|&i| match &files[i].moved_from {
                Some(from) => format!("{} (moved from {from})", files[i].path),
                None => files[i].path.clone(),
            })
            .collect();
        let described: Vec<&str> = described.iter().map(String::as_str).collect();
        let message = commit_message(
            &r.title,
            &description,
            &described,
            &elsewhere,
            &link,
            trailer("Co-authored-by", &author),
            if r.reviewer.is_some() {
                trailer("Reviewed-by", &reviewer)
            } else {
                String::new()
            },
        );
        match repo.commit_files(&changes, &message).await {
            Ok(done) => {
                let mut note = format!("{}: {}", repo.name, done.commit);
                if let Some(Err(e)) = &done.pushed {
                    note.push_str(&format!(" (not pushed: {e})"));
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
                for &i in idx {
                    sqlx::query(
                        "UPDATE request_file SET commit_hash = ? WHERE request_id = ? AND position = ?",
                    )
                    .bind(&done.commit)
                    .bind(id)
                    .bind(files[i].position)
                    .execute(pool)
                    .await?;
                }
                audit::record(
                    pool,
                    Some(user),
                    "request_committed",
                    Some(paths[0]),
                    serde_json::json!({
                        "request": id,
                        "commit": done.commit,
                        "files": paths,
                        "pushed": done.pushed.as_ref().map(|p| p.is_ok()),
                    }),
                )
                .await;
                made.push((repo.name.clone(), note));
            }
            Err(e) => {
                tracing::error!("committing request {id} ({}): {e:?}", paths.join(", "));
                failure = Some(e);
                break;
            }
        }
    }

    let version = event_version(&shown);
    let notes: Vec<String> = made.iter().map(|(_, n)| n.clone()).collect();
    match failure {
        None => {
            // A single commit is told by its hash, as it always was.
            let note = match made.as_slice() {
                [(_, n)] => n.split_once(": ").map_or(n.clone(), |(_, h)| h.to_string()),
                _ => notes.join("\n"),
            };
            let mut tx = pool.begin_write().await?;
            sqlx::query(
                "UPDATE review_request SET state = 'committed',
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ?",
            )
            .bind(id)
            .execute(&mut *tx)
            .await?;
            sqlx::query("UPDATE request_file SET open = 0, copy_id = NULL WHERE request_id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await?;
            // The copies are done with: their versions and overlays go too.
            for copy in copies(&files) {
                sqlx::query("DELETE FROM copy WHERE id = ?")
                    .bind(copy)
                    .execute(&mut *tx)
                    .await?;
            }
            add_event(&mut tx, id, user, "commit", &note, version).await?;
            tx.commit().await?;
            crate::notify::event(state, id, user, "commit", "").await;
        }
        Some(CommitError::Stale) if before == 0 && made.is_empty() => {
            let mut tx = pool.begin_write().await?;
            sqlx::query(
                "UPDATE review_request SET state = 'changes_requested',
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ? AND state = 'approved'",
            )
            .bind(id)
            .execute(&mut *tx)
            .await?;
            set_copies(&mut tx, &files, "in_review", "open").await?;
            let text = if files.len() == 1 {
                "The file has changed in git since the copy was started, so nothing was committed. Bring the changes into the copy and submit it again."
            } else {
                "A file has changed in git since its copy was started, so nothing was committed. Bring the changes into the copies and submit the request again."
            };
            add_event(&mut tx, id, user, "commit_failed", text, version).await?;
            tx.commit().await?;
            crate::notify::event(state, id, user, "commit_failed", text).await;
            audit::record(
                pool,
                Some(user),
                "commit_failed",
                Some(&r.path),
                serde_json::json!({ "request": id, "reason": "stale" }),
            )
            .await;
        }
        Some(e) => {
            let (reason, mut text) = match &e {
                CommitError::Stale => (
                    "stale".to_string(),
                    "Not all was committed: a file has changed in git since its copy was started. An administrator must deal with it, then commit the request again.".to_string(),
                ),
                CommitError::LocalChanges => (
                    "local_changes".to_string(),
                    "Nothing more was committed: a file has changes in CF Creator's working clone that are not committed. An administrator must deal with them, then commit the request again.".to_string(),
                ),
                CommitError::Git(g) => (
                    g.to_string(),
                    "Nothing more was committed: git failed (see the server's log). Try again, or ask an administrator.".to_string(),
                ),
            };
            if before == 0 && made.is_empty() {
                text = text.replace("Nothing more was committed", "Nothing was committed");
            }
            if !notes.is_empty() {
                text.push_str(&format!("\nCommitted so far: {}", notes.join(", ")));
            }
            if files.len() == 1 && matches!(e, CommitError::LocalChanges) {
                text = format!(
                    "Nothing was committed: {} has changes in CF Creator's working clone that are not committed. An administrator must deal with them, then commit the request again.",
                    r.path
                );
            }
            let mut tx = pool.begin_write().await?;
            add_event(&mut tx, id, user, "commit_failed", &text, version).await?;
            tx.commit().await?;
            crate::notify::event(state, id, user, "commit_failed", &text).await;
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
