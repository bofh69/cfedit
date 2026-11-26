//! The audit log: sign-ins, account, group, role and grant changes, and
//! copies started and discarded, newest first at `GET /events`.

use crate::api::{ApiError, ApiResult, SharedState, bad_request};
use crate::auth::CurrentUser;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use sqlx::SqlitePool;

pub fn router() -> Router<SharedState> {
    Router::new().route("/events", get(list))
}

/// Writes one event. A failure is logged, never returned: the action it
/// records has already happened.
pub async fn record(
    pool: &SqlitePool,
    actor: Option<&CurrentUser>,
    kind: &str,
    path: Option<&str>,
    payload: serde_json::Value,
) {
    let done = sqlx::query(
        "INSERT INTO event (actor_id, actor, type, path, payload) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(actor.map(|a| a.id))
    .bind(actor.map(|a| a.name.as_str()))
    .bind(kind)
    .bind(path)
    .bind(payload.to_string())
    .execute(pool)
    .await;
    if let Err(e) = done {
        tracing::error!("audit log: {kind}: {e}");
    }
}

#[derive(Deserialize)]
struct EventQuery {
    /// Events about this path, or under it when it ends in `/`.
    path: Option<String>,
    /// Events by this user name.
    actor: Option<String>,
    /// Events at or after this time (`2026-11-26T10:00:00Z`).
    since: Option<String>,
    /// Events with an id below this, to page back.
    before: Option<i64>,
    limit: Option<i64>,
}

#[derive(sqlx::FromRow)]
struct Row {
    id: i64,
    at: String,
    actor: Option<String>,
    #[sqlx(rename = "type")]
    kind: String,
    path: Option<String>,
    payload: String,
}

#[derive(Serialize)]
struct Event {
    id: i64,
    at: String,
    actor: Option<String>,
    #[serde(rename = "type")]
    kind: String,
    path: Option<String>,
    payload: Box<RawValue>,
}

/// The log, newest first. Administrators only.
async fn list(
    State(state): State<SharedState>,
    user: CurrentUser,
    Query(q): Query<EventQuery>,
) -> ApiResult<Json<Vec<Event>>> {
    if !user.is_admin {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "only administrators can read the audit log",
        ));
    }
    if q.since.as_deref().is_some_and(|s| s.len() > 40) {
        return Err(bad_request("invalid since"));
    }
    let limit = q.limit.unwrap_or(200).clamp(1, 1000);
    // A path ending in `/` asks for everything under it.
    let (exact, prefix) = match q.path.as_deref() {
        Some(p) if p.ends_with('/') => (None, Some(format!("{}%", p.replace('%', "")))),
        Some(p) => (Some(p.to_string()), None),
        None => (None, None),
    };
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, at, actor, type, path, payload FROM event \
         WHERE (?1 IS NULL OR path = ?1) AND (?2 IS NULL OR path LIKE ?2) \
         AND (?3 IS NULL OR actor = ?3) AND (?4 IS NULL OR at >= ?4) \
         AND (?5 IS NULL OR id < ?5) \
         ORDER BY id DESC LIMIT ?6",
    )
    .bind(exact)
    .bind(prefix)
    .bind(&q.actor)
    .bind(&q.since)
    .bind(q.before)
    .bind(limit)
    .fetch_all(&state.store.pool)
    .await?;
    let events = rows
        .into_iter()
        .map(|r| Event {
            id: r.id,
            at: r.at,
            actor: r.actor,
            kind: r.kind,
            path: r.path,
            payload: RawValue::from_string(r.payload)
                .unwrap_or_else(|_| RawValue::from_string("{}".into()).expect("valid JSON")),
        })
        .collect();
    Ok(Json(events))
}
