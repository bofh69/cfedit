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
    /// The arch index for the arch repository's current HEAD, rebuilt when
    /// HEAD moves.
    pub arch_index: tokio::sync::Mutex<Option<Arc<ArchIndex>>>,
    /// Every quest in the repositories' `.quests` files.
    pub quest_index: crate::quests::QuestCache,
    /// What refers to each quest.
    pub quest_refs: crate::quests::QuestRefCache,
    /// What starts each CFAnim scene.
    pub anim_refs: crate::anims::AnimRefCache,
    pub store: crate::store::Store,
    pub metrics: crate::metrics::Metrics,
    /// Requests without a session act as user 1, an administrator.
    pub single_user: bool,
    /// Mark the session cookie `Secure`.
    pub secure_cookies: bool,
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
        .route("/map/{*path}", get(map))
        .route("/arches", get(arches))
        .route("/arches/{name}", get(arch_detail))
        .route("/faces/{face}", get(face))
        .route("/face-index", get(face_index))
        .route("/quests", get(crate::quests::quests))
        .route("/quest-refs", get(crate::quests::quest_refs))
        .route("/anim-refs", get(crate::anims::anim_refs))
        .route("/repositories/{name}/fetch", post(fetch))
        .route("/hooks/git/{name}", post(webhook))
        .route("/parse/map", post(parse_map))
        .merge(crate::auth::router())
        .merge(crate::passkey::router())
        .merge(crate::oidc::router())
        .merge(crate::tokens::router())
        .merge(crate::admin::router())
        .merge(crate::audit::router())
        .merge(crate::copies::router())
        .merge(crate::objects::router())
        // Unknown API paths answer here, not with the web client's pages.
        .fallback(|| async { ApiError::new(StatusCode::NOT_FOUND, "no such API endpoint") })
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
}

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

pub type ApiResult<T> = Result<T, ApiError>;

pub fn bad_request(msg: &str) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, msg.into())
}

/// Splits `mount/rest` into the repository and the path inside it.
pub fn resolve<'a>(state: &'a AppState, path: &'a str) -> ApiResult<(&'a Repository, &'a str)> {
    if !valid_path(path) {
        return Err(bad_request("invalid path"));
    }
    // Dot files are not shown to clients; answer as if they did not exist.
    if is_hidden(path) {
        return Err(ApiError(StatusCode::NOT_FOUND, "not found".into()));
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
            let path = format!("{}/{rel}", repo.mount);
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

/// Returns the arch index for the arch repository's HEAD, building it if
/// HEAD has moved since the last build.
pub(crate) async fn arch_index(state: &AppState) -> ApiResult<Arc<ArchIndex>> {
    let repo = state
        .repositories
        .iter()
        .find(|r| r.arches)
        .ok_or_else(|| {
            ApiError(
                StatusCode::NOT_FOUND,
                "no arch repository configured".into(),
            )
        })?;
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
                for name in archindex::add_arches(&text, &mut index.arches) {
                    index.sources.insert(name, path.clone());
                }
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
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "no such arch".into()))?;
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
    let o = object.ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "no such arch".into()))?;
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
        return Err(bad_request("invalid face name"));
    }
    let index = arch_index(&state).await?;
    let path = index
        .faces
        .get(&face)
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "no such face".into()))?;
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

fn repository_by_name<'a>(state: &'a AppState, name: &str) -> ApiResult<&'a Repository> {
    state
        .repositories
        .iter()
        .find(|r| r.name == name)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "no such repository"))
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
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "webhooks are not enabled"))?;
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
