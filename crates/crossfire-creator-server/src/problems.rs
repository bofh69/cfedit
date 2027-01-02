//! What administrators should know about: approved requests whose commit
//! failed, repositories whose commits were not pushed (with push on), and
//! repositories that cannot follow their upstream. The web client shows the
//! count beside "Administration" and the list on its own tab.

use crate::api::{ApiError, ApiResult, SharedState, repository_by_name};
use crate::audit;
use crate::auth::CurrentUser;
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
};
use serde::Serialize;

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/admin/problems", get(problems))
        .route("/repositories/{name}/push", post(push))
}

/// An approved request that is not committed.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct StuckRequest {
    pub id: i64,
    pub title: String,
    pub path: String,
    pub author: String,
    pub updated_at: String,
    /// What the last failed commit said.
    pub reason: Option<String>,
}

/// A repository that needs looking at.
#[derive(Debug, Serialize)]
pub struct RepositoryProblem {
    pub name: String,
    /// Commits not pushed, when the repository pushes after each commit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unpushed: Option<usize>,
    /// Why the last fetch failed, unless one has succeeded since.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fetch_error: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Problems {
    pub requests: Vec<StuckRequest>,
    pub repositories: Vec<RepositoryProblem>,
    /// Requests and repositories in all.
    pub count: usize,
}

pub async fn list(state: &SharedState) -> ApiResult<Problems> {
    let requests: Vec<StuckRequest> = sqlx::query_as(
        "SELECT r.id, r.title, r.path, r.author, r.updated_at,
             (SELECT c.body FROM review_comment c
              WHERE c.request_id = r.id AND c.kind = 'commit_failed'
              ORDER BY c.id DESC LIMIT 1) AS reason
         FROM review_request r WHERE r.state = 'approved' ORDER BY r.updated_at",
    )
    .fetch_all(&state.store.pool)
    .await?;
    let mut repositories = Vec::new();
    for repo in &state.repositories {
        let unpushed = if repo.push {
            match repo.unpushed().await {
                Ok(Some(n)) if n > 0 => Some(n),
                Ok(_) => None,
                Err(e) => {
                    tracing::warn!("{}: counting unpushed commits: {e}", repo.name);
                    None
                }
            }
        } else {
            None
        };
        let fetch_error = repo.last_update_error();
        if unpushed.is_some() || fetch_error.is_some() {
            repositories.push(RepositoryProblem {
                name: repo.name.clone(),
                unpushed,
                fetch_error,
            });
        }
    }
    let count = requests.len() + repositories.len();
    Ok(Problems {
        requests,
        repositories,
        count,
    })
}

async fn problems(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Problems>> {
    if !user.is_admin {
        return Err(ApiError::forbidden("only administrators can do this"));
    }
    Ok(Json(list(&state).await?))
}

/// Pushes a repository's branch now: after a push that failed.
async fn push(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(name): Path<String>,
) -> ApiResult<Json<Problems>> {
    if !user.is_admin {
        return Err(ApiError::forbidden("only administrators can do this"));
    }
    let repo = repository_by_name(&state, &name)?;
    let result = repo.push_now().await;
    audit::record(
        &state.store.pool,
        Some(&user),
        if result.is_ok() {
            "pushed"
        } else {
            "push_failed"
        },
        None,
        serde_json::json!({ "repository": name, "error": result.as_ref().err() }),
    )
    .await;
    if let Err(e) = result {
        tracing::error!("{name}: push failed: {e}");
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            format!("the push failed: {e}"),
        ));
    }
    Ok(Json(list(&state).await?))
}
