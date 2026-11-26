//! Editor objects: random groups, shape groups, prefabs, palettes, content
//! types and examples,
//! stored in the database rather than in git. Each belongs to a user and is
//! private or shared; everyone sees their own and the shared ones, and only
//! the owner or an administrator can change or delete one (others copy it
//! instead).
//!
//! The server keeps each definition as opaque JSON; the editor knows its
//! shape.

use crate::api::{ApiError, ApiResult, SharedState, bad_request};
use crate::auth::CurrentUser;
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post, put},
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

/// Largest definition, as JSON; prefabs of big areas are the largest.
pub const MAX_DATA: usize = 1024 * 1024;
const MAX_NAME: usize = 200;
const KINDS: [&str; 6] = ["random", "shape", "prefab", "palette", "content", "example"];

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/editor-objects", get(list).post(create))
        .route("/editor-objects/{id}", put(update).get(show).delete(remove))
        .route("/editor-objects/{id}/restore", post(restore))
}

#[derive(Debug, sqlx::FromRow)]
struct Row {
    id: i64,
    owner_id: i64,
    owner: String,
    kind: String,
    name: String,
    shared: bool,
    data: String,
    version: i64,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Serialize)]
pub struct EditorObject {
    pub id: i64,
    pub kind: String,
    pub name: String,
    pub shared: bool,
    /// The owner's display name.
    pub owner: String,
    /// Whether the current user owns it, and so may change it.
    pub mine: bool,
    pub version: i64,
    pub created_at: String,
    pub updated_at: String,
    pub data: Box<RawValue>,
}

impl EditorObject {
    /// `user_id` is who asks, for [`EditorObject::mine`].
    fn from_row(r: Row, user_id: i64) -> ApiResult<Self> {
        let data = RawValue::from_string(r.data).map_err(|_| {
            ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "stored data is not JSON")
        })?;
        Ok(EditorObject {
            id: r.id,
            kind: r.kind,
            name: r.name,
            shared: r.shared,
            owner: r.owner,
            mine: r.owner_id == user_id,
            version: r.version,
            created_at: r.created_at,
            updated_at: r.updated_at,
            data,
        })
    }
}

#[derive(Deserialize)]
struct ListQuery {
    kind: Option<String>,
}

async fn list(
    State(state): State<SharedState>,
    user: CurrentUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<EditorObject>>> {
    if let Some(k) = &q.kind
        && !KINDS.contains(&k.as_str())
    {
        return Err(bad_request("unknown kind"));
    }
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT o.id, o.owner_id, u.display_name AS owner, o.kind, o.name, \
         o.shared, o.data, o.version, o.created_at, o.updated_at \
         FROM editor_object o JOIN user u ON u.id = o.owner_id \
         WHERE (o.owner_id = ? OR o.shared = 1) AND (? IS NULL OR o.kind = ?) \
         AND o.deleted_at IS NULL \
         ORDER BY o.kind, o.name COLLATE NOCASE, o.id",
    )
    .bind(user.id)
    .bind(&q.kind)
    .bind(&q.kind)
    .fetch_all(&state.store.pool)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|r| EditorObject::from_row(r, user.id))
            .collect::<ApiResult<_>>()?,
    ))
}

/// An object the current user can see, or 404.
async fn load(state: &SharedState, user: &CurrentUser, id: i64) -> ApiResult<EditorObject> {
    let row: Option<Row> = sqlx::query_as(
        "SELECT o.id, o.owner_id, u.display_name AS owner, o.kind, o.name, \
         o.shared, o.data, o.version, o.created_at, o.updated_at \
         FROM editor_object o JOIN user u ON u.id = o.owner_id \
         WHERE o.id = ? AND (o.owner_id = ? OR o.shared = 1) AND o.deleted_at IS NULL",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.store.pool)
    .await?;
    let row = row.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "no such editor object"))?;
    EditorObject::from_row(row, user.id)
}

async fn show(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Json<EditorObject>> {
    Ok(Json(load(&state, &user, id).await?))
}

#[derive(Deserialize)]
struct NewObject {
    kind: String,
    name: String,
    #[serde(default)]
    shared: bool,
    data: Box<RawValue>,
}

fn check(name: &str, data: &RawValue) -> ApiResult<()> {
    if name.trim().is_empty() || name.len() > MAX_NAME {
        return Err(bad_request("the name must be 1 to 200 characters"));
    }
    if data.get().len() > MAX_DATA {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "definition too large",
        ));
    }
    if !data.get().trim_start().starts_with('{') {
        return Err(bad_request("data must be a JSON object"));
    }
    Ok(())
}

async fn create(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(o): Json<NewObject>,
) -> ApiResult<(StatusCode, Json<EditorObject>)> {
    if !KINDS.contains(&o.kind.as_str()) {
        return Err(bad_request("unknown kind"));
    }
    check(&o.name, &o.data)?;
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO editor_object (owner_id, kind, name, shared, data) \
         VALUES (?, ?, ?, ?, ?) RETURNING id",
    )
    .bind(user.id)
    .bind(&o.kind)
    .bind(o.name.trim())
    .bind(o.shared)
    .bind(o.data.get())
    .fetch_one(&state.store.pool)
    .await?;
    Ok((StatusCode::CREATED, Json(load(&state, &user, id).await?)))
}

#[derive(Deserialize)]
struct Update {
    name: String,
    shared: bool,
    data: Box<RawValue>,
    /// The version the change was made to; a newer one is a conflict.
    version: i64,
}

async fn update(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(u): Json<Update>,
) -> ApiResult<Json<EditorObject>> {
    check(&u.name, &u.data)?;
    let current = load(&state, &user, id).await?;
    if !current.mine && !user.is_admin {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "only the owner can change this; make a copy instead",
        ));
    }
    let done = sqlx::query(
        "UPDATE editor_object SET name = ?, shared = ?, data = ?, version = version + 1, \
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') \
         WHERE id = ? AND version = ? AND deleted_at IS NULL",
    )
    .bind(u.name.trim())
    .bind(u.shared)
    .bind(u.data.get())
    .bind(id)
    .bind(u.version)
    .execute(&state.store.pool)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "it was changed elsewhere; reload it and try again",
        ));
    }
    Ok(Json(load(&state, &user, id).await?))
}

async fn remove(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    let current = load(&state, &user, id).await?;
    if !current.mine && !user.is_admin {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "only the owner can delete this",
        ));
    }
    // Only marked, so it can be restored; objects marked over a day ago
    // are purged now (and hourly).
    sqlx::query(
        "UPDATE editor_object SET deleted_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') \
         WHERE id = ?",
    )
    .bind(id)
    .execute(&state.store.pool)
    .await?;
    purge_deleted(&state.store.pool).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Removes for good the editor objects deleted over a day ago (a deletion
/// can be undone until then). Run at start-up, hourly, and on each delete.
pub async fn purge_deleted(pool: &sqlx::SqlitePool) -> Result<u64, sqlx::Error> {
    let done = sqlx::query(
        "DELETE FROM editor_object WHERE deleted_at IS NOT NULL \
         AND deleted_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day')",
    )
    .execute(pool)
    .await?;
    Ok(done.rows_affected())
}

/// Undoes a deletion: the object comes back with its id and data.
async fn restore(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Json<EditorObject>> {
    let done = sqlx::query(
        "UPDATE editor_object SET deleted_at = NULL \
         WHERE id = ? AND (owner_id = ? OR ?) AND deleted_at IS NOT NULL",
    )
    .bind(id)
    .bind(user.id)
    .bind(user.is_admin)
    .execute(&state.store.pool)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "nothing deleted to restore",
        ));
    }
    Ok(Json(load(&state, &user, id).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::copies::LOCAL_USER;

    #[tokio::test]
    async fn purges_only_objects_deleted_over_a_day_ago() {
        let dir = tempfile::tempdir().unwrap();
        let store = crate::store::Store::open(dir.path()).await.unwrap();
        // When each was deleted, as an SQLite date offset from now.
        for (name, deleted) in [
            ("kept", None),
            ("recent", Some("-1 hour")),
            ("old", Some("-2 days")),
        ] {
            sqlx::query(
                "INSERT INTO editor_object (owner_id, kind, name, data, deleted_at) \
                 VALUES (?, 'random', ?, '{}', \
                 CASE WHEN ? IS NULL THEN NULL \
                 ELSE strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?) END)",
            )
            .bind(LOCAL_USER)
            .bind(name)
            .bind(deleted)
            .bind(deleted)
            .execute(&store.pool)
            .await
            .unwrap();
        }
        assert_eq!(purge_deleted(&store.pool).await.unwrap(), 1);
        let left: Vec<String> = sqlx::query_scalar("SELECT name FROM editor_object ORDER BY name")
            .fetch_all(&store.pool)
            .await
            .unwrap();
        assert_eq!(left, ["kept", "recent"]);
    }
}
