//! Sync profiles: what a user's own Crossfire server should hold, for the
//! `cfsync` agent beside it to pull.
//!
//! A profile is a base (each repository's branch head, or a commit pinned
//! per repository), the path patterns to include (within what the user
//! may read), and overlays: the user's copies and open review requests,
//! in order, each placing its files at their paths over git's. The server
//! materialises it as a manifest, every file's path, blob id and size,
//! with a generation that goes up whenever the manifest changes.
//!
//! Files are named by their git blob id (for a copy, the id git would give
//! its bytes), so the same content always has the same id, wherever it
//! comes from, and the agent checks what it gets by hashing it as git
//! does.
//!
//! - `GET`, `POST /sync/profiles`, `GET`, `PUT`, `DELETE
//!   /sync/profiles/{id}`: the user's profiles (changes need a session).
//!   `GET /sync/profiles?fresh=true` first brings each generation up to
//!   date, so the agents' status says truly whether they are in sync.
//! - `GET /sync/profiles/{id}/manifest`: the manifest.
//! - `GET /sync/profiles/{id}/watch?since=N`: waits (up to about a
//!   minute) until the generation is past `N`, and says which it is.
//! - `GET /sync/profiles/{id}/blobs/{blob}`, `POST
//!   /sync/profiles/{id}/blobs` (`{"ids"}`): file contents, one or many,
//!   for blobs in the manifest only.
//! - `PUT /sync/profiles/{id}/status`: what the agent last did, shown in
//!   the web client.
//! - `GET /sync/profiles/{id}/export`: every file of the manifest in a
//!   `.tar.gz`, at its path in Crossfire Creator (`maps/…`, `arch/…`).

use crate::access::{Permission, matches, valid_pattern};
use crate::api::{ApiError, ApiResult, SharedState};
use crate::auth::CurrentUser;
use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use serde::{Deserialize, Serialize};
use sha1::Digest as _;
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// A profile has this many overlays at most …
const MAX_OVERLAYS: usize = 50;
/// … and this many include patterns.
const MAX_PATTERNS: usize = 20;
/// A batch of blobs holds this many bytes at most.
const MAX_BATCH: u64 = 32 << 20;
/// A manifest is built again at least this often, so a change of rights
/// shows.
const MANIFEST_TTL: Duration = Duration::from_secs(60);
/// How long a watch waits.
const WATCH: Duration = Duration::from_secs(55);
/// The file lists of this many commits are kept.
const BLOB_LISTS: usize = 16;

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/sync/profiles", get(list).post(create))
        .route("/sync/profiles/{id}", get(show).put(update).delete(remove))
        .route("/sync/profiles/{id}/manifest", get(manifest))
        .route("/sync/profiles/{id}/watch", get(watch))
        .route("/sync/profiles/{id}/blobs", axum::routing::post(blobs))
        .route("/sync/profiles/{id}/blobs/{blob}", get(blob))
        .route("/sync/profiles/{id}/status", put(set_status))
        .route("/sync/profiles/{id}/export", get(export))
}

/// Where a file's bytes are.
#[derive(Clone)]
enum Source {
    /// A blob of the repository with this index.
    Git(usize),
    /// A blob in the store (a copy's version), by SHA-256.
    Store(String),
}

#[derive(Clone)]
struct Entry {
    path: String,
    id: String,
    size: u64,
    source: Source,
}

struct Built {
    key: String,
    at: Instant,
    generation: i64,
    files: Arc<Vec<Entry>>,
    by_id: Arc<HashMap<String, Source>>,
}

/// A commit's files: path, blob id and size.
type BlobList = Arc<Vec<(String, String, u64)>>;

/// The manifests built, the commits' file lists (which never change, so
/// manifests built again, of any profile, need not list them again), and
/// a signal that a copy changed.
#[derive(Default)]
pub struct SyncState {
    built: tokio::sync::Mutex<HashMap<i64, Built>>,
    blobs: tokio::sync::Mutex<HashMap<(usize, String), BlobList>>,
    changed: tokio::sync::Notify,
}

impl SyncState {
    /// Wakes the watches: an overlay may have changed.
    pub fn changed(&self) {
        self.changed.notify_waiters();
    }
}

/// The files of repository `i` at `commit` (a full commit id).
async fn blob_list(state: &SharedState, i: usize, commit: &str) -> ApiResult<BlobList> {
    let key = (i, commit.to_string());
    if let Some(l) = state.sync.blobs.lock().await.get(&key) {
        return Ok(l.clone());
    }
    let list = Arc::new(state.repositories[i].list_blobs(commit).await?);
    let mut lists = state.sync.blobs.lock().await;
    if lists.len() >= BLOB_LISTS {
        lists.clear();
    }
    lists.insert(key, list.clone());
    Ok(list)
}

/// The id git gives a blob of these bytes: SHA-1 (40 hex digits), or
/// SHA-256 for repositories that use it (`long`).
pub fn git_blob_id(bytes: &[u8], long: bool) -> String {
    let header = format!("blob {}\0", bytes.len());
    if long {
        let mut h = sha2::Sha256::new();
        h.update(header.as_bytes());
        h.update(bytes);
        hex(&h.finalize())
    } else {
        let mut h = sha1::Sha1::new();
        h.update(header.as_bytes());
        h.update(bytes);
        hex(&h.finalize())
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "snake_case", tag = "kind", content = "id")]
pub enum Overlay {
    Copy(i64),
    Request(i64),
}

#[derive(sqlx::FromRow)]
struct Row {
    id: i64,
    owner_id: i64,
    name: String,
    include: String,
    pins: String,
    overlays: String,
    generation: i64,
    status: Option<String>,
    status_at: Option<String>,
    updated_at: String,
}

#[derive(Serialize)]
struct Profile {
    id: i64,
    name: String,
    include: Vec<String>,
    /// Commits pinned per repository; the others follow their branch.
    pins: BTreeMap<String, String>,
    overlays: Vec<Overlay>,
    generation: i64,
    /// What the agent last reported, and when.
    status: Option<serde_json::Value>,
    status_at: Option<String>,
}

impl Row {
    fn include(&self) -> Vec<String> {
        serde_json::from_str(&self.include).unwrap_or_default()
    }
    fn pins(&self) -> BTreeMap<String, String> {
        serde_json::from_str(&self.pins).unwrap_or_default()
    }
    fn overlays(&self) -> Vec<Overlay> {
        serde_json::from_str(&self.overlays).unwrap_or_default()
    }
    fn profile(&self) -> Profile {
        Profile {
            id: self.id,
            name: self.name.clone(),
            include: self.include(),
            pins: self.pins(),
            overlays: self.overlays(),
            generation: self.generation,
            status: self
                .status
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok()),
            status_at: self.status_at.clone(),
        }
    }
}

macro_rules! select_profile {
    ($rest:literal) => {
        concat!(
            "SELECT id, owner_id, name, include, pins, overlays, generation, ",
            "status, status_at, updated_at FROM sync_profile ",
            $rest
        )
    };
}

async fn load(state: &SharedState, user: &CurrentUser, id: i64) -> ApiResult<Row> {
    let row: Option<Row> = sqlx::query_as(select_profile!("WHERE id = ?"))
        .bind(id)
        .fetch_optional(&state.store.pool)
        .await?;
    row.filter(|r| r.owner_id == user.id)
        .ok_or_else(|| ApiError::not_found("no such sync profile"))
}

fn session_only(user: &CurrentUser) -> ApiResult<()> {
    if user.token.is_some() {
        return Err(ApiError::forbidden(
            "API tokens cannot change sync profiles",
        ));
    }
    Ok(())
}

#[derive(Deserialize)]
struct ListQuery {
    #[serde(default)]
    fresh: bool,
}

async fn list(
    State(state): State<SharedState>,
    user: CurrentUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<Profile>>> {
    let select = || {
        sqlx::query_as::<_, Row>(select_profile!("WHERE owner_id = ? ORDER BY name"))
            .bind(user.id)
            .fetch_all(&state.store.pool)
    };
    let mut rows = select().await?;
    if q.fresh && !rows.is_empty() {
        for row in &rows {
            current(&state, &user, row).await?;
        }
        rows = select().await?;
    }
    Ok(Json(rows.iter().map(Row::profile).collect()))
}

async fn show(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Json<Profile>> {
    Ok(Json(load(&state, &user, id).await?.profile()))
}

#[derive(Deserialize)]
struct ProfileBody {
    name: String,
    #[serde(default = "default_include")]
    include: Vec<String>,
    #[serde(default)]
    pins: BTreeMap<String, String>,
    #[serde(default)]
    overlays: Vec<Overlay>,
}

fn default_include() -> Vec<String> {
    vec!["maps/**".into(), "arch/**".into()]
}

/// Checks a profile's fields; pins are resolved to full commit ids.
async fn checked(
    state: &SharedState,
    user: &CurrentUser,
    mut b: ProfileBody,
) -> ApiResult<ProfileBody> {
    b.name = b.name.trim().to_string();
    if b.name.is_empty() || b.name.len() > 100 || b.name.contains('\n') {
        return Err(ApiError::bad_request(
            "a profile needs a name (100 characters at most)",
        ));
    }
    if b.include.is_empty() || b.include.len() > MAX_PATTERNS {
        return Err(ApiError::bad_request(format!(
            "give 1 to {MAX_PATTERNS} path patterns to include"
        )));
    }
    for p in &mut b.include {
        *p = p.trim().to_string();
        if !valid_pattern(p) {
            return Err(ApiError::bad_request(format!("invalid pattern: {p}")));
        }
    }
    for (repo, commit) in &mut b.pins {
        let r = state
            .repositories
            .iter()
            .find(|r| &r.name == repo)
            .ok_or_else(|| ApiError::bad_request(format!("no repository {repo}")))?;
        *commit = r
            .resolve_commit(commit.trim())
            .await
            .map_err(|_| ApiError::bad_request(format!("no commit {commit} in {repo}")))?;
    }
    if b.overlays.len() > MAX_OVERLAYS {
        return Err(ApiError::bad_request(format!(
            "{MAX_OVERLAYS} overlays at most"
        )));
    }
    for o in &b.overlays {
        match o {
            Overlay::Copy(c) => {
                let owner: Option<i64> =
                    sqlx::query_scalar("SELECT owner_id FROM copy WHERE id = ?")
                        .bind(c)
                        .fetch_optional(&state.store.pool)
                        .await?;
                if owner != Some(user.id) {
                    return Err(ApiError::bad_request(format!("no copy {c} of yours")));
                }
            }
            Overlay::Request(r) => {
                crate::requests::overlay_files(state, user, *r)
                    .await
                    .map_err(|_| ApiError::bad_request(format!("no request {r} you can see")))?;
            }
        }
    }
    Ok(b)
}

async fn create(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(b): Json<ProfileBody>,
) -> ApiResult<(StatusCode, Json<Profile>)> {
    session_only(&user)?;
    let b = checked(&state, &user, b).await?;
    let id: Result<i64, sqlx::Error> = sqlx::query_scalar(
        "INSERT INTO sync_profile (owner_id, name, include, pins, overlays)
         VALUES (?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(user.id)
    .bind(&b.name)
    .bind(json(&b.include))
    .bind(json(&b.pins))
    .bind(json(&b.overlays))
    .fetch_one(&state.store.pool)
    .await;
    let id = match id {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            return Err(ApiError::conflict("you have a profile of that name"));
        }
        other => other?,
    };
    Ok((
        StatusCode::CREATED,
        Json(load(&state, &user, id).await?.profile()),
    ))
}

fn json<T: Serialize>(v: &T) -> String {
    serde_json::to_string(v).unwrap_or_default()
}

async fn update(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(b): Json<ProfileBody>,
) -> ApiResult<Json<Profile>> {
    session_only(&user)?;
    load(&state, &user, id).await?;
    let b = checked(&state, &user, b).await?;
    let done = sqlx::query(
        "UPDATE sync_profile SET name = ?, include = ?, pins = ?, overlays = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?",
    )
    .bind(&b.name)
    .bind(json(&b.include))
    .bind(json(&b.pins))
    .bind(json(&b.overlays))
    .bind(id)
    .execute(&state.store.pool)
    .await;
    match done {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => {
            return Err(ApiError::conflict("you have a profile of that name"));
        }
        other => other?,
    };
    state.sync.changed();
    Ok(Json(load(&state, &user, id).await?.profile()))
}

async fn remove(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    session_only(&user)?;
    load(&state, &user, id).await?;
    sqlx::query("DELETE FROM sync_profile WHERE id = ?")
        .bind(id)
        .execute(&state.store.pool)
        .await?;
    state.sync.built.lock().await.remove(&id);
    Ok(StatusCode::NO_CONTENT)
}

/// What the manifest is made of, cheap to find: each repository's commit
/// and each overlay file's blob. The same inputs make the same manifest.
struct Inputs {
    commits: Vec<String>,
    /// (path, SHA-256 in the store), in the order they are laid on; no
    /// SHA-256 takes the file away (a moved copy's old path).
    overlays: Vec<(String, Option<String>)>,
    key: String,
}

async fn inputs(state: &SharedState, user: &CurrentUser, row: &Row) -> ApiResult<Inputs> {
    let pins = row.pins();
    let mut commits = Vec::new();
    for r in &state.repositories {
        commits.push(match pins.get(&r.name) {
            Some(c) => c.clone(),
            None => r.head().await?,
        });
    }
    let mut overlays = Vec::new();
    for o in row.overlays() {
        match o {
            Overlay::Copy(c) => {
                let path: Option<(String, i64, Option<String>)> =
                    sqlx::query_as("SELECT path, owner_id, moved_from FROM copy WHERE id = ?")
                        .bind(c)
                        .fetch_optional(&state.store.pool)
                        .await?;
                // A copy gone (committed or discarded) lays nothing on.
                let Some((path, _, moved_from)) = path.filter(|p| p.1 == user.id) else {
                    continue;
                };
                if let Some(from) = moved_from {
                    overlays.push((from, None));
                }
                if let Some(v) = crate::copies::current_version(state, c).await? {
                    overlays.push((path, Some(v.blob_sha256)));
                }
            }
            // A request closed, or no longer visible, lays nothing on.
            Overlay::Request(r) => {
                if let Ok(files) = crate::requests::overlay_files(state, user, r).await {
                    overlays.extend(files);
                }
            }
        }
    }
    let mut h = sha2::Sha256::new();
    for part in [&row.updated_at, &row.include] {
        h.update(part.as_bytes());
        h.update(b"\n");
    }
    for c in &commits {
        h.update(c.as_bytes());
        h.update(b"\n");
    }
    for (p, b) in &overlays {
        h.update(format!("{p}\t{}\n", b.as_deref().unwrap_or("-")).as_bytes());
    }
    Ok(Inputs {
        commits,
        overlays,
        key: hex(&h.finalize()),
    })
}

/// The profile's manifest, built again when its inputs changed (or it is
/// old); the generation goes up when what it lists changed.
async fn current(
    state: &SharedState,
    user: &CurrentUser,
    row: &Row,
) -> ApiResult<(i64, Arc<Vec<Entry>>, Arc<HashMap<String, Source>>)> {
    let inputs = inputs(state, user, row).await?;
    {
        let built = state.sync.built.lock().await;
        if let Some(b) = built.get(&row.id)
            && b.key == inputs.key
            && b.at.elapsed() < MANIFEST_TTL
        {
            return Ok((b.generation, b.files.clone(), b.by_id.clone()));
        }
    }
    let access = user.access(state).await?;
    let include = row.include();
    let wanted =
        |path: &str| include.iter().any(|p| matches(p, path)) && access.can(path, Permission::Read);
    let mut files: BTreeMap<String, Entry> = BTreeMap::new();
    let mut long = false;
    for (i, (repo, commit)) in state.repositories.iter().zip(&inputs.commits).enumerate() {
        for (rel, id, size) in blob_list(state, i, commit).await?.iter() {
            long |= id.len() == 64;
            let path = repo.full_path(rel);
            if wanted(&path) {
                files.insert(
                    path.clone(),
                    Entry {
                        path,
                        id: id.clone(),
                        size: *size,
                        source: Source::Git(i),
                    },
                );
            }
        }
    }
    for (path, sha) in &inputs.overlays {
        if !access.can(path, Permission::Read) {
            continue;
        }
        let Some(sha) = sha else {
            files.remove(path);
            continue;
        };
        let bytes = state.store.get_blob(sha).await?;
        files.insert(
            path.clone(),
            Entry {
                path: path.clone(),
                id: git_blob_id(&bytes, long),
                size: bytes.len() as u64,
                source: Source::Store(sha.clone()),
            },
        );
    }
    let files: Vec<Entry> = files.into_values().collect();
    let mut h = sha2::Sha256::new();
    for f in &files {
        h.update(format!("{}\t{}\n", f.path, f.id).as_bytes());
    }
    let digest = hex(&h.finalize());
    // The generation moves with what is listed, once per change.
    let generation: i64 = sqlx::query_scalar(
        "UPDATE sync_profile SET generation = generation + (COALESCE(digest, '') != ?1),
             digest = ?1
         WHERE id = ?2 RETURNING generation",
    )
    .bind(&digest)
    .bind(row.id)
    .fetch_one(&state.store.pool)
    .await?;
    let by_id: HashMap<String, Source> = files
        .iter()
        .map(|f| (f.id.clone(), f.source.clone()))
        .collect();
    let (files, by_id) = (Arc::new(files), Arc::new(by_id));
    state.sync.built.lock().await.insert(
        row.id,
        Built {
            key: inputs.key,
            at: Instant::now(),
            generation,
            files: files.clone(),
            by_id: by_id.clone(),
        },
    );
    Ok((generation, files, by_id))
}

#[derive(Serialize)]
struct ManifestEntry<'a> {
    path: &'a str,
    id: &'a str,
    size: u64,
}

async fn manifest(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    let row = load(&state, &user, id).await?;
    let (generation, files, _) = current(&state, &user, &row).await?;
    let entries: Vec<ManifestEntry> = files
        .iter()
        .map(|f| ManifestEntry {
            path: &f.path,
            id: &f.id,
            size: f.size,
        })
        .collect();
    Ok(Json(serde_json::json!({ "generation": generation, "files": entries })).into_response())
}

#[derive(Deserialize)]
struct WatchQuery {
    #[serde(default)]
    since: i64,
}

async fn watch(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Query(q): Query<WatchQuery>,
) -> ApiResult<Json<serde_json::Value>> {
    let deadline = Instant::now() + WATCH;
    loop {
        // Read again each time: the profile itself may change.
        let row = load(&state, &user, id).await?;
        let (generation, _, _) = current(&state, &user, &row).await?;
        if generation != q.since || Instant::now() >= deadline {
            return Ok(Json(serde_json::json!({ "generation": generation })));
        }
        // A saved copy wakes it at once; git moving is seen within seconds.
        let _ = tokio::time::timeout(Duration::from_secs(2), state.sync.changed.notified()).await;
    }
}

async fn bytes_of(state: &SharedState, source: &Source, id: &str) -> ApiResult<Vec<u8>> {
    Ok(match source {
        Source::Git(i) => state.repositories[*i].blob(id).await?,
        Source::Store(sha) => state.store.get_blob(sha).await?,
    })
}

async fn blob(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path((id, blob)): Path<(i64, String)>,
) -> ApiResult<Response> {
    let row = load(&state, &user, id).await?;
    let (_, _, by_id) = current(&state, &user, &row).await?;
    let source = by_id
        .get(&blob)
        .ok_or_else(|| ApiError::not_found("no such file in the manifest"))?;
    let bytes = bytes_of(&state, source, &blob).await?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream"),
            // Named by its content: it never changes.
            (
                header::CACHE_CONTROL,
                "private, max-age=31536000, immutable",
            ),
        ],
        bytes,
    )
        .into_response())
}

#[derive(Deserialize)]
struct BlobsBody {
    ids: Vec<String>,
}

/// Many blobs in one response, each as `<id> <size>\n`, its bytes and
/// `\n`. At most [`MAX_BATCH`] bytes: the agent asks for the rest next.
async fn blobs(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(b): Json<BlobsBody>,
) -> ApiResult<Response> {
    let row = load(&state, &user, id).await?;
    let (_, files, by_id) = current(&state, &user, &row).await?;
    let sizes: HashMap<&str, u64> = files.iter().map(|f| (f.id.as_str(), f.size)).collect();
    let mut total = 0;
    let mut out = Vec::new();
    for blob in &b.ids {
        let (Some(source), Some(size)) = (by_id.get(blob), sizes.get(blob.as_str())) else {
            return Err(ApiError::not_found(format!(
                "{blob} is not in the manifest"
            )));
        };
        if total > 0 && total + size > MAX_BATCH {
            return Err(ApiError::bad_request(format!(
                "ask for {} MiB at most at once",
                MAX_BATCH >> 20
            )));
        }
        total += size;
        let bytes = bytes_of(&state, source, blob).await?;
        out.extend(format!("{blob} {}\n", bytes.len()).as_bytes());
        out.extend(bytes);
        out.push(b'\n');
    }
    Ok((
        [(header::CONTENT_TYPE, "application/octet-stream")],
        Body::from(out),
    )
        .into_response())
}

#[derive(Deserialize, Serialize)]
struct Status {
    /// The generation now on the user's server.
    generation: i64,
    /// Files written and deleted in the last sync.
    #[serde(default)]
    changed: usize,
    /// Files not written: someone else's at the path, or changed there.
    #[serde(default)]
    conflicts: Vec<String>,
    #[serde(default)]
    errors: Vec<String>,
    /// The agent's name for itself (its host, say).
    #[serde(default)]
    agent: Option<String>,
}

async fn set_status(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(mut s): Json<Status>,
) -> ApiResult<StatusCode> {
    load(&state, &user, id).await?;
    s.conflicts.truncate(100);
    s.errors.truncate(100);
    for t in s.conflicts.iter_mut().chain(s.errors.iter_mut()) {
        t.truncate(500);
    }
    if let Some(a) = &mut s.agent {
        a.truncate(100);
    }
    sqlx::query(
        "UPDATE sync_profile SET status = ?, status_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?",
    )
    .bind(json(&s))
    .bind(id)
    .execute(&state.store.pool)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Files read at once for an export.
const EXPORT_CHUNK: usize = 256;

fn io_error(e: impl std::fmt::Display) -> ApiError {
    ApiError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        format!("making the archive: {e}"),
    )
}

/// A name for the archive made of the profile's: letters, digits, `-`
/// and `_`.
fn archive_name(name: &str, generation: i64) -> String {
    let mut base: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    base = base.trim_matches('-').to_string();
    if base.is_empty() {
        base = "crossfire-creator".into();
    }
    format!("{base}-{generation}.tar.gz")
}

/// Every file of the profile's manifest in a `.tar.gz`, at its path in
/// Crossfire Creator. It is written to a temporary file (read from git and the store
/// a chunk at a time) and sent from there.
async fn export(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Response> {
    let row = load(&state, &user, id).await?;
    let (generation, files, _) = current(&state, &user, &row).await?;
    let file = tempfile::tempfile().map_err(io_error)?;
    let gz = flate2::write::GzEncoder::new(file, flate2::Compression::default());
    let mut builder = tar::Builder::new(gz);
    let mtime = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    for chunk in files.chunks(EXPORT_CHUNK) {
        let mut bytes: Vec<Option<Vec<u8>>> = vec![None; chunk.len()];
        // From git, one batch per repository.
        for (r, repo) in state.repositories.iter().enumerate() {
            let (at, ids): (Vec<usize>, Vec<String>) = chunk
                .iter()
                .enumerate()
                .filter(|(_, f)| matches!(f.source, Source::Git(i) if i == r))
                .map(|(n, f)| (n, f.id.clone()))
                .unzip();
            if ids.is_empty() {
                continue;
            }
            for (n, b) in at.into_iter().zip(repo.read_blobs(&ids).await?) {
                bytes[n] = b;
            }
        }
        for (n, f) in chunk.iter().enumerate() {
            if let Source::Store(sha) = &f.source {
                bytes[n] = Some(state.store.get_blob(sha).await?);
            }
        }
        let entries: Vec<(String, Vec<u8>)> = chunk
            .iter()
            .zip(bytes)
            .map(|(f, b)| {
                b.map(|b| (f.path.clone(), b))
                    .ok_or_else(|| io_error(format!("{} could not be read", f.path)))
            })
            .collect::<ApiResult<_>>()?;
        builder = tokio::task::spawn_blocking(move || {
            for (path, b) in entries {
                let mut header = tar::Header::new_gnu();
                header.set_size(b.len() as u64);
                header.set_mode(0o644);
                header.set_mtime(mtime);
                header.set_entry_type(tar::EntryType::Regular);
                builder.append_data(&mut header, &path, &b[..])?;
            }
            Ok::<_, std::io::Error>(builder)
        })
        .await
        .map_err(io_error)?
        .map_err(io_error)?;
    }
    let file = tokio::task::spawn_blocking(move || {
        let mut file = builder.into_inner()?.finish()?;
        std::io::Seek::rewind(&mut file)?;
        Ok::<_, std::io::Error>(file)
    })
    .await
    .map_err(io_error)?
    .map_err(io_error)?;
    let size = file.metadata().map_err(io_error)?.len();
    let stream = tokio_util::io::ReaderStream::new(tokio::fs::File::from_std(file));
    Ok((
        [
            (header::CONTENT_TYPE, "application/gzip".to_string()),
            (header::CONTENT_LENGTH, size.to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!(
                    "attachment; filename=\"{}\"",
                    archive_name(&row.name, generation)
                ),
            ),
        ],
        Body::from_stream(stream),
    )
        .into_response())
}
