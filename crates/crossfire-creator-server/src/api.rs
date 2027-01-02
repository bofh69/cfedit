//! The HTTP API under `/api/v1`.
//!
//! Every request except `/health`, sign-in and webhooks needs a signed-in
//! user (see [`crate::auth`]); files are filtered and checked against the
//! user's grants (see [`crate::access`]).

use crate::access::Permission;
use crate::archindex::{self, ArchIndex};
use crate::auth::CurrentUser;
use crate::paths::{is_hidden, valid_commit, valid_path};
use crate::repo::{GitError, Repository};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub struct AppState {
    pub repositories: Vec<Repository>,
    /// Extra directories the arch impact check reads.
    pub scan_sources: Vec<crate::config::ScanSource>,
    /// Notifications are e-mailed too (`[mail]`).
    pub mail: bool,
    /// Sync profiles' manifests, and the signal that copies changed.
    pub sync: crate::sync::SyncState,
    /// The arch index for the arch repository's current HEAD, rebuilt when
    /// HEAD moves.
    pub arch_index: tokio::sync::Mutex<Option<Arc<ArchIndex>>>,
    /// Every quest in the repositories' `.quests` files.
    pub quest_index: crate::quests::QuestCache,
    /// What refers to each quest.
    pub quest_refs: crate::quests::QuestRefCache,
    /// What starts each CFAnim scene.
    pub anim_refs: crate::anims::AnimRefCache,
    pub dialogue_refs: crate::dialogues::DialogueRefCache,
    pub store: crate::store::Store,
    pub metrics: crate::metrics::Metrics,
    /// Requests without a session act as user 1, an administrator.
    pub single_user: bool,
    /// Mark the session cookie `Secure`.
    pub secure_cookies: bool,
    /// The path Crossfire Creator is served under (`public_url`'s), without a trailing
    /// `/`: empty at the root. Cookie paths and redirects start with it.
    pub base_path: String,
    /// The address users open Crossfire Creator at (`public_url`), without a trailing
    /// `/`, for links in commit messages.
    pub base_url: String,
    pub login_failures: crate::auth::LoginFailures,
    pub passkeys: crate::passkey::Passkeys,
    pub oidc: crate::oidc::Oidc,
}

pub type SharedState = Arc<AppState>;

pub fn router(state: SharedState) -> Router {
    Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/repositories", get(repositories))
        .route("/files", get(files))
        .route("/content/{*path}", get(content))
        .route("/history/{*path}", get(history))
        .route("/diff/{*path}", get(diff))
        .route("/map/{*path}", get(map))
        .route("/arches", get(arches))
        .route("/arches/{name}", get(arch_detail))
        .route("/faces/{face}", get(face))
        .route("/face-index", get(face_index))
        .route("/quests", get(crate::quests::quests))
        .route("/quest-refs", get(crate::quests::quest_refs))
        .route("/anim-refs", get(crate::anims::anim_refs))
        .route("/dialogue-refs", get(crate::dialogues::dialogue_refs))
        .route("/exits-into/{*path}", get(crate::exits::exits_into_map))
        .route("/links-into/{*path}", get(crate::exits::links_into_map))
        .route("/repositories/{name}/fetch", post(fetch))
        .route("/hooks/git/{name}", post(webhook))
        .route("/parse/map", post(parse_map))
        .merge(crate::auth::router())
        .merge(crate::passkey::router())
        .merge(crate::oidc::router())
        .merge(crate::tokens::router())
        .merge(crate::problems::router())
        .merge(crate::settings::router())
        .merge(crate::notify::router())
        .merge(crate::sync::router())
        .merge(crate::admin::router())
        .merge(crate::audit::router())
        .merge(crate::copies::router())
        .merge(crate::requests::router())
        .merge(crate::objects::router())
        // Unknown API paths answer here, not with the web client's pages.
        .fallback(|| async { ApiError::not_found("no such API endpoint") })
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            crate::metrics::track,
        ))
        // A saved file of MAX_SIZE, escaped in JSON, plus a message.
        .layer(axum::extract::DefaultBodyLimit::max(
            crate::copies::MAX_SIZE * 2 + 64 * 1024,
        ))
        .layer(axum::middleware::from_fn(json_errors))
        .with_state(state)
}

/// Gives axum's own error responses (bad JSON, a bad path or query value,
/// a body over the limit) the same `{"error": "..."}` shape as ours.
async fn json_errors(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let res = next.run(req).await;
    let status = res.status();
    let is_json = res
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|v| v.as_bytes().starts_with(b"application/json"));
    if !(status.is_client_error() || status.is_server_error()) || is_json {
        return res;
    }
    let body = axum::body::to_bytes(res.into_body(), 64 * 1024)
        .await
        .unwrap_or_default();
    let text = String::from_utf8_lossy(&body).trim().to_string();
    let message = if text.is_empty() {
        status.canonical_reason().unwrap_or("error").to_lowercase()
    } else {
        text
    };
    (status, Json(serde_json::json!({ "error": message }))).into_response()
}

/// Why bytes that are not UTF-8 cannot be opened: where the first bad
/// byte is, and what to do (most such Crossfire files are Latin-1).
pub fn not_utf8(bytes: &[u8], e: &std::str::Utf8Error) -> String {
    let at = e.valid_up_to();
    let line = bytes[..at].iter().filter(|&&b| b == b'\n').count() + 1;
    format!(
        "The file is not UTF-8 text: line {line} has the byte 0x{:02x}, so it is probably \
         Latin-1. CF Creator opens UTF-8 files only; convert it in git first (for example with \
         `iconv -f latin1 -t utf-8`).",
        bytes[at]
    )
}

/// The bytes as UTF-8 text, or why not.
pub fn utf8_text(bytes: Vec<u8>) -> ApiResult<String> {
    String::from_utf8(bytes).map_err(|e| {
        ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            not_utf8(e.as_bytes(), &e.utf8_error()),
        )
    })
}

/// The media type to serve a file from git or a copy as.
pub fn content_type(path: &str, bytes: &[u8]) -> &'static str {
    if path.ends_with(".png") {
        "image/png"
    } else if std::str::from_utf8(bytes).is_ok() {
        "text/plain; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

/// The repository arches are read from; [`arch_index`] has checked there
/// is one.
fn arch_repo(state: &AppState) -> &crate::repo::Repository {
    state
        .repositories
        .iter()
        .find(|r| r.arches)
        .expect("checked in arch_index")
}

/// An error response with a JSON body `{"error": "..."}`.
pub struct ApiError(StatusCode, String);

impl ApiError {
    pub fn new(status: StatusCode, message: impl Into<String>) -> Self {
        ApiError(status, message.into())
    }

    /// 400: the request is malformed or asks for something invalid.
    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, message)
    }

    /// 403: the user may not do this.
    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, message)
    }

    /// 404: there is no such thing (or the user may not know of it).
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, message)
    }

    /// 409: the request clashes with the current state.
    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, message)
    }

    /// 500: logs `detail` and answers with the short, safe `message`.
    pub fn internal(message: &str, detail: impl std::fmt::Display) -> Self {
        tracing::error!("{message}: {detail}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, message)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(serde_json::json!({ "error": self.1 }))).into_response()
    }
}

impl From<GitError> for ApiError {
    fn from(e: GitError) -> Self {
        match e {
            GitError::NotFound => ApiError::not_found("not found"),
            GitError::Failed(msg) => {
                tracing::error!("git failed: {msg}");
                ApiError(StatusCode::INTERNAL_SERVER_ERROR, "git failed".into())
            }
        }
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        ApiError::internal("database error", e)
    }
}

impl From<anyhow::Error> for ApiError {
    fn from(e: anyhow::Error) -> Self {
        ApiError::internal("storage error", format_args!("{e:#}"))
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

/// Splits `mount/rest` into the repository and the path inside it.
pub fn resolve<'a>(state: &'a AppState, path: &'a str) -> ApiResult<(&'a Repository, &'a str)> {
    if !valid_path(path) {
        return Err(ApiError::bad_request("invalid path"));
    }
    // Dot files are not shown to clients; answer as if they did not exist.
    if is_hidden(path) {
        return Err(ApiError::not_found("not found"));
    }
    let (repo, rest) = state
        .repositories
        .iter()
        .find_map(|r| Some((r, r.relative(path)?)))
        .ok_or_else(|| ApiError::not_found("no such repository"))?;
    // Nor are the parts of a repository outside its `dirs`.
    if !repo.shows(rest) {
        return Err(ApiError::not_found("not found"));
    }
    Ok((repo, rest))
}

#[derive(Deserialize)]
struct CommitQuery {
    commit: Option<String>,
}

impl CommitQuery {
    fn commit(&self) -> ApiResult<Option<&str>> {
        match self.commit.as_deref() {
            Some(c) if !valid_commit(c) => Err(ApiError::bad_request("invalid commit")),
            c => Ok(c),
        }
    }
}

#[derive(Serialize)]
struct RepositoryInfo {
    name: String,
    /// Empty for a repository that shows only `dirs`.
    mount: String,
    dirs: Vec<String>,
}

async fn repositories(
    State(state): State<SharedState>,
    _user: CurrentUser,
) -> Json<Vec<RepositoryInfo>> {
    Json(
        state
            .repositories
            .iter()
            .map(|r| RepositoryInfo {
                name: r.name.clone(),
                mount: r.mount.clone(),
                dirs: r.dirs.clone(),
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
    user: CurrentUser,
    Query(q): Query<FilesQuery>,
) -> ApiResult<Json<FileList>> {
    let access = user.access(&state).await?;
    let limit = q.limit.unwrap_or(5000).min(200_000);
    let prefix = q.prefix.unwrap_or_default();
    let needle = q.q.unwrap_or_default().to_lowercase();
    let mut files = Vec::new();
    let mut truncated = false;
    for repo in &state.repositories {
        for rel in repo.list_files().await? {
            let path = repo.full_path(&rel);
            if !path.starts_with(&prefix)
                || !path.to_lowercase().contains(&needle)
                || !access.can(&path, Permission::Read)
            {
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
    user: CurrentUser,
    Path(path): Path<String>,
    Query(q): Query<CommitQuery>,
) -> ApiResult<Response> {
    let (repo, rel) = resolve(&state, &path)?;
    user.require(&state, &path, Permission::Read).await?;
    let bytes = repo.content(rel, q.commit()?).await?;
    Ok((
        [
            (header::CONTENT_TYPE, content_type(rel, &bytes)),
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
    user: CurrentUser,
    Path(path): Path<String>,
    Query(q): Query<HistoryQuery>,
) -> ApiResult<Response> {
    let (repo, rel) = resolve(&state, &path)?;
    user.require(&state, &path, Permission::Read).await?;
    let entries = repo.history(rel, q.limit.unwrap_or(100).min(1000)).await?;
    Ok(Json(entries).into_response())
}

#[derive(Deserialize)]
struct DiffQuery {
    /// Missing: the file did not exist (it was added in `to`).
    from: Option<String>,
    /// Missing: the branch head.
    to: Option<String>,
}

/// One hunk of a text diff. Each line starts with ` `, `-` or `+`.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Hunk {
    pub old_start: usize,
    pub new_start: usize,
    pub lines: Vec<String>,
}

#[derive(Serialize)]
struct DiffReply {
    from: Option<String>,
    to: String,
    #[serde(flatten)]
    changes: Changes,
}

/// What changed between two versions of a file: the text diff and, for
/// maps and arch files, what changed object by object.
#[derive(Serialize)]
pub struct Changes {
    /// Git found the file binary: no hunks.
    binary: bool,
    hunks: Vec<Hunk>,
    /// Lines added and removed.
    added: usize,
    removed: usize,
    /// Hunks after the first `MAX_DIFF_LINES` lines were left out.
    truncated: bool,
    /// For maps and arch files: what changed, object by object.
    structure: Option<cf_formats::diff::StructureDiff>,
    /// Tiles or arches after the first `MAX_DIFF_ITEMS` were left out.
    structure_truncated: bool,
}

const MAX_DIFF_LINES: usize = 20_000;
const MAX_DIFF_ITEMS: usize = 2_000;

/// Reads `git diff` output for one file into hunks. Returns them, whether
/// git called the file binary, and the lines added and removed.
pub fn parse_diff(out: &str) -> (Vec<Hunk>, bool, usize, usize) {
    let (mut hunks, mut binary, mut added, mut removed) = (Vec::<Hunk>::new(), false, 0, 0);
    let mut in_hunk = false;
    for line in out.split_inclusive('\n') {
        let line = line.strip_suffix('\n').unwrap_or(line);
        if let Some(rest) = line.strip_prefix("@@ -") {
            // `@@ -a[,b] +c[,d] @@ …`
            let mut parts = rest.split(' ');
            let start = |s: Option<&str>| -> usize {
                s.and_then(|s| s.trim_start_matches(['-', '+']).split(',').next())
                    .and_then(|n| n.parse().ok())
                    .unwrap_or(0)
            };
            let old_start = start(parts.next());
            let new_start = start(parts.next());
            hunks.push(Hunk {
                old_start,
                new_start,
                lines: Vec::new(),
            });
            in_hunk = true;
        } else if !in_hunk {
            if line.starts_with("Binary files ") || line == "GIT binary patch" {
                binary = true;
            }
        } else if let Some(h) = hunks.last_mut() {
            match line.as_bytes().first() {
                Some(b'+') => added += 1,
                Some(b'-') => removed += 1,
                Some(b' ') => {}
                // `\ No newline at end of file`, or the next file's header.
                _ => continue,
            }
            h.lines.push(line.to_string());
        }
    }
    (hunks, binary, added, removed)
}

/// Keeps whole hunks up to `MAX_DIFF_LINES` lines. Returns whether any
/// were left out.
fn cap_hunks(hunks: &mut Vec<Hunk>) -> bool {
    let mut total = 0;
    let keep = hunks
        .iter()
        .position(|h| {
            total += h.lines.len();
            total > MAX_DIFF_LINES
        })
        .map(|i| i.max(1));
    match keep {
        Some(n) if n < hunks.len() => {
            hunks.truncate(n);
            true
        }
        _ => false,
    }
}

async fn diff(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(path): Path<String>,
    Query(q): Query<DiffQuery>,
) -> ApiResult<Response> {
    let (repo, rel) = resolve(&state, &path)?;
    user.require(&state, &path, Permission::Read).await?;
    for c in [&q.from, &q.to].into_iter().flatten() {
        if !valid_commit(c) {
            return Err(ApiError::bad_request("invalid commit"));
        }
    }
    let to = repo
        .resolve_commit(q.to.as_deref().unwrap_or("HEAD"))
        .await?;
    let from = match &q.from {
        Some(c) => Some(repo.resolve_commit(c).await?),
        None => None,
    };
    let read = async |commit: &str| match repo.content(rel, Some(commit)).await {
        Ok(b) => Ok(Some(b)),
        Err(GitError::NotFound) => Ok(None),
        Err(e) => Err(e),
    };
    let new = read(&to).await?;
    let old = match &from {
        Some(c) => read(c).await?,
        None => None,
    };
    if old.is_none() && new.is_none() {
        return Err(ApiError::not_found("not found"));
    }
    let git_diff = match &from {
        Some(f) => Some(repo.diff(rel, f, &to).await?),
        None => None,
    };
    let changes = changes(old, new, git_diff).await?;
    Ok(Json(DiffReply { from, to, changes }).into_response())
}

/// The changes from `old` to `new` (`None`: the file is not there).
/// `git_diff` is git's diff of the two when there is one; without it every
/// line of `new` is new.
pub async fn changes(
    old: Option<Vec<u8>>,
    new: Option<Vec<u8>>,
    git_diff: Option<Vec<u8>>,
) -> ApiResult<Changes> {
    let (mut hunks, binary, added, removed) = match git_diff {
        Some(out) => parse_diff(&String::from_utf8_lossy(&out)),
        None => {
            // Added in `to`: every line is new.
            let bytes = new.as_deref().unwrap_or_default();
            match std::str::from_utf8(bytes) {
                Ok(text) if !bytes.contains(&0) => {
                    let lines: Vec<String> = text.lines().map(|l| format!("+{l}")).collect();
                    let n = lines.len();
                    let hunks = if n == 0 {
                        Vec::new()
                    } else {
                        vec![Hunk {
                            old_start: 0,
                            new_start: 1,
                            lines,
                        }]
                    };
                    (hunks, false, n, 0)
                }
                _ => (Vec::new(), true, 0, 0),
            }
        }
    };
    let truncated = cap_hunks(&mut hunks);
    let (structure, structure_truncated) = tokio::task::spawn_blocking(move || {
        let doc = |b: &Option<Vec<u8>>| {
            b.as_ref()
                .and_then(|b| std::str::from_utf8(b).ok())
                .and_then(|t| cf_formats::parse(t).ok().flatten())
        };
        let (a, b) = (doc(&old), doc(&new));
        // A side that is there but does not parse: no structure to compare.
        if (old.is_some() && a.is_none()) || (new.is_some() && b.is_none()) {
            return (None, false);
        }
        let mut s = cf_formats::diff::diff(a.as_ref(), b.as_ref());
        let cut = match &mut s {
            Some(cf_formats::diff::StructureDiff::Map { tiles, .. }) => {
                let cut = tiles.len() > MAX_DIFF_ITEMS;
                tiles.truncate(MAX_DIFF_ITEMS);
                cut
            }
            Some(cf_formats::diff::StructureDiff::Arch { arches }) => {
                let cut = arches.len() > MAX_DIFF_ITEMS;
                arches.truncate(MAX_DIFF_ITEMS);
                cut
            }
            None => false,
        };
        (s, cut)
    })
    .await
    .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Changes {
        binary,
        hunks,
        added,
        removed,
        truncated,
        structure,
        structure_truncated,
    })
}

async fn map(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(path): Path<String>,
    Query(q): Query<CommitQuery>,
) -> ApiResult<Response> {
    let (repo, rel) = resolve(&state, &path)?;
    user.require(&state, &path, Permission::Read).await?;
    map_response(repo.content(rel, q.commit()?).await?)
}

/// Parses map bytes into the JSON map view, or a 422 with the parse error.
pub fn map_response(bytes: Vec<u8>) -> ApiResult<Response> {
    let text = utf8_text(bytes)?;
    let doc = cf_formats::parse(&text)
        .map_err(|e| ApiError(StatusCode::UNPROCESSABLE_ENTITY, e.to_string()))?;
    let view = doc
        .as_ref()
        .and_then(cf_formats::map_view)
        .ok_or_else(|| ApiError(StatusCode::UNPROCESSABLE_ENTITY, "not a map".into()))?;
    Ok(Json(view).into_response())
}

/// Returns the arch index for the arch repository's HEAD, building it if
/// HEAD has moved since the last build.
pub(crate) async fn arch_index(state: &AppState) -> ApiResult<Arc<ArchIndex>> {
    let repo = state
        .repositories
        .iter()
        .find(|r| r.arches)
        .ok_or_else(|| ApiError::not_found("no arch repository configured"))?;
    let head = repo.head().await?;
    // Holding the lock while building makes concurrent requests wait for
    // one build instead of starting several.
    let mut cached = state.arch_index.lock().await;
    if let Some(index) = cached.as_ref()
        && index.commit == head
    {
        return Ok(index.clone());
    }
    let started = std::time::Instant::now();
    let files = repo.list_tree(&head).await?;
    let wanted: Vec<String> = files
        .iter()
        .filter(|p| p.ends_with(".arc") || p.ends_with(".face") || p.ends_with(".trs"))
        .cloned()
        .collect();
    let contents = repo.read_many(&head, &wanted).await?;
    // Parsing every arch and face file is CPU work; keep it off the async
    // workers.
    let index = tokio::task::spawn_blocking(move || {
        let mut index = ArchIndex {
            commit: head,
            tile_size: 32,
            faces: archindex::faces_from_files(&files),
            ..Default::default()
        };
        for (path, bytes) in wanted.iter().zip(contents) {
            let Some(text) = bytes.and_then(|b| String::from_utf8(b).ok()) else {
                continue;
            };
            if path.ends_with(".arc") {
                archindex::add_arch_file(path, &text, &mut index);
            } else if path.ends_with(".trs") {
                archindex::add_treasure_file(path, &text, &mut index.treasures);
            } else {
                archindex::add_face_file(
                    path,
                    &text,
                    &mut index.animations,
                    &mut index.smooth_faces,
                    &mut index.frames,
                );
            }
        }
        index
    })
    .await
    .map_err(|e| {
        ApiError(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("arch index: {e}"),
        )
    })?;
    tracing::info!(
        "arch index for {}: {} arches, {} faces, {} animations, {} treasure lists in {:?}",
        index.commit,
        index.arches.len(),
        index.faces.len(),
        index.animations.len(),
        index.treasures.len(),
        started.elapsed()
    );
    let index = Arc::new(index);
    *cached = Some(index.clone());
    Ok(index)
}

/// The arch index and faces are what every map is drawn with, so any
/// signed-in user may read them, as with [`face`] and [`arch_detail`].
async fn arches(
    State(state): State<SharedState>,
    _user: CurrentUser,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let index = arch_index(&state).await?;
    let etag = format!("\"{}-{}\"", index.commit, archindex::INDEX_FORMAT);
    if headers
        .get(header::IF_NONE_MATCH)
        .is_some_and(|v| v.as_bytes() == etag.as_bytes())
    {
        return Ok((StatusCode::NOT_MODIFIED, [(header::ETAG, etag)]).into_response());
    }
    Ok((
        [
            (header::ETAG, etag),
            (header::CACHE_CONTROL, "no-cache".to_string()),
        ],
        Json(index.as_ref().clone()),
    )
        .into_response())
}

/// Every face name with an image, and every animation's frames: what the
/// arch and face editors offer and preview. Cached like the arch index.
async fn face_index(
    State(state): State<SharedState>,
    _user: CurrentUser,
    headers: HeaderMap,
) -> ApiResult<Response> {
    #[derive(Serialize)]
    struct FaceIndex<'a> {
        commit: &'a str,
        /// Face name to its image's path in the arch repository.
        faces: &'a std::collections::BTreeMap<String, String>,
        animations: &'a std::collections::BTreeMap<String, archindex::Animation>,
    }
    let index = arch_index(&state).await?;
    let etag = format!("\"faces-{}-{}\"", index.commit, archindex::INDEX_FORMAT);
    if headers
        .get(header::IF_NONE_MATCH)
        .is_some_and(|v| v.as_bytes() == etag.as_bytes())
    {
        return Ok((StatusCode::NOT_MODIFIED, [(header::ETAG, etag)]).into_response());
    }
    let body = FaceIndex {
        commit: &index.commit,
        faces: &index.faces,
        animations: &index.frames,
    };
    Ok((
        [
            (header::ETAG, etag),
            (header::CACHE_CONTROL, "no-cache".to_string()),
        ],
        Json(body),
    )
        .into_response())
}

#[derive(Serialize)]
struct ArchDetail {
    name: String,
    /// The arch's own attributes, in file order.
    attrs: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    msg: Option<String>,
    /// The `.arc` file it is defined in.
    source: String,
}

/// One arch's definition: what map objects of it inherit.
async fn arch_detail(
    State(state): State<SharedState>,
    _user: CurrentUser,
    Path(name): Path<String>,
) -> ApiResult<Response> {
    let index = arch_index(&state).await?;
    let source = index
        .sources
        .get(&name)
        .ok_or_else(|| ApiError::not_found("no such arch"))?;
    let repo = arch_repo(&state);
    let bytes = repo.content(source, Some(&index.commit)).await?;
    let text = String::from_utf8_lossy(&bytes);
    let doc = cf_formats::parse_as(&text, cf_formats::FileKind::Arch)
        .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    // The head object, not a `More` part that happens to share the name.
    let mut after_more = false;
    let object = doc.items.iter().find_map(|item| match item {
        cf_formats::Item::More(_) => {
            after_more = true;
            None
        }
        cf_formats::Item::Object(o) => {
            let head = !after_more;
            after_more = false;
            (head && o.name == name).then_some(o)
        }
        cf_formats::Item::Raw(_) => None,
    });
    let o = object.ok_or_else(|| ApiError::not_found("no such arch"))?;
    let attrs = o
        .body
        .iter()
        .filter_map(|f| match f {
            cf_formats::Field::Attr { key, value, .. } => {
                Some((key.clone(), value.clone().unwrap_or_default()))
            }
            _ => None,
        })
        .collect();
    let detail = ArchDetail {
        name: name.clone(),
        attrs,
        msg: o.block("msg"),
        source: source.clone(),
    };
    Ok((
        [(header::CACHE_CONTROL, "no-cache".to_string())],
        Json(detail),
    )
        .into_response())
}

#[derive(Deserialize)]
struct FaceQuery {
    /// The arch commit the client's index came from; makes the URL immutable.
    v: Option<String>,
}

async fn face(
    State(state): State<SharedState>,
    _user: CurrentUser,
    Path(face): Path<String>,
    Query(q): Query<FaceQuery>,
) -> ApiResult<Response> {
    if face.is_empty() || face.len() > 200 || face.contains(['/', '\\']) {
        return Err(ApiError::bad_request("invalid face name"));
    }
    let index = arch_index(&state).await?;
    let path = index
        .faces
        .get(&face)
        .ok_or_else(|| ApiError::not_found("no such face"))?;
    let repo = arch_repo(&state);
    let bytes = repo.content(path, Some(&index.commit)).await?;
    let cache = if q.v.as_deref() == Some(index.commit.as_str()) {
        "private, max-age=31536000, immutable"
    } else {
        "private, max-age=300"
    };
    Ok((
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::CACHE_CONTROL, cache),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response())
}

/// Minimum time between two updates of the same repository.
const MIN_FETCH_GAP: std::time::Duration = std::time::Duration::from_secs(10);

pub(crate) fn repository_by_name<'a>(state: &'a AppState, name: &str) -> ApiResult<&'a Repository> {
    state
        .repositories
        .iter()
        .find(|r| r.name == name)
        .ok_or_else(|| ApiError::not_found("no such repository"))
}

async fn run_update(repo: &Repository) -> ApiResult<Response> {
    match repo.update(MIN_FETCH_GAP).await {
        Ok(result) => Ok(Json(result).into_response()),
        Err(GitError::Failed(msg)) => {
            tracing::warn!("{}: update failed: {msg}", repo.name);
            Err(ApiError::new(
                StatusCode::BAD_GATEWAY,
                "fetch or fast-forward failed; see the server log",
            ))
        }
        Err(e) => Err(e.into()),
    }
}

/// Fetches now and fast-forwards the checked-out branch.
async fn fetch(
    State(state): State<SharedState>,
    _user: CurrentUser,
    Path(name): Path<String>,
) -> ApiResult<Response> {
    run_update(repository_by_name(&state, &name)?).await
}

/// A push notification from the git host, verified with the repository's
/// `webhook_secret`.
async fn webhook(
    State(state): State<SharedState>,
    Path(name): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<Response> {
    let repo = repository_by_name(&state, &name)?;
    let secret = repo
        .webhook_secret
        .as_deref()
        .ok_or_else(|| ApiError::not_found("webhooks are not enabled"))?;
    if !crate::webhook::verify(secret, &headers, &body) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "bad webhook signature",
        ));
    }
    run_update(repo).await
}

/// Parses map text sent by the client (e.g. unsaved edits) into the map view.
async fn parse_map(_user: CurrentUser, body: Bytes) -> ApiResult<Response> {
    map_response(body.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_git_diff_output() {
        let out = "diff --git a/f b/f\nindex 1..2 100644\n--- a/f\n+++ b/f\n\
                   @@ -1,2 +1,2 @@ ctx\n a\n-b\n+c\n\\ No newline at end of file\n\
                   @@ -10 +10,2 @@\n x\n+y\n";
        let (hunks, binary, added, removed) = parse_diff(out);
        assert!(!binary);
        assert_eq!((added, removed), (2, 1));
        assert_eq!(hunks.len(), 2);
        assert_eq!((hunks[0].old_start, hunks[0].new_start), (1, 1));
        assert_eq!(hunks[0].lines, vec![" a", "-b", "+c"]);
        assert_eq!((hunks[1].old_start, hunks[1].new_start), (10, 10));
        let (hunks, binary, ..) =
            parse_diff("diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n");
        assert!(binary && hunks.is_empty());
    }

    #[test]
    fn caps_long_diffs_by_whole_hunks() {
        let hunk = |n: usize| Hunk {
            old_start: 1,
            new_start: 1,
            lines: vec!["+x".to_string(); n],
        };
        let mut h = vec![hunk(MAX_DIFF_LINES - 1), hunk(5)];
        assert!(cap_hunks(&mut h));
        assert_eq!(h.len(), 1);
        // A first hunk over the limit is kept whole.
        let mut h = vec![hunk(MAX_DIFF_LINES + 1)];
        assert!(!cap_hunks(&mut h));
        let mut h = vec![hunk(3), hunk(3)];
        assert!(!cap_hunks(&mut h));
    }
}
