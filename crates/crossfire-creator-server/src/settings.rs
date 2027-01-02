//! Each user's settings for the web client, such as which map checks run.
//!
//! `GET /me/settings` gives them all as one JSON object, `PUT
//! /me/settings/{key}` sets one to the JSON value sent, and `DELETE`
//! takes it away, back to the client's default. The server does not read
//! the values; it only keeps them, within limits. Requests made with an
//! API token cannot read or change them.

use crate::api::{ApiError, ApiResult, SharedState};
use crate::auth::CurrentUser;
use crate::store::BeginWrite;
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::get,
};
use serde_json::{Map, Value};

/// The most settings a user may have.
const MAX_SETTINGS: i64 = 100;
/// The longest a setting's value may be, as JSON.
const MAX_VALUE: usize = 16 * 1024;

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/me/settings", get(list))
        .route("/me/settings/{key}", axum::routing::put(set).delete(remove))
}

/// Refuses requests made with an API token: settings belong to the
/// browser client.
fn no_token(user: &CurrentUser) -> ApiResult<()> {
    if user.token.is_some() {
        return Err(ApiError::forbidden(
            "settings are kept for a signed-in browser, not for API tokens",
        ));
    }
    Ok(())
}

/// Whether `key` is a setting's name: 1 to 64 lowercase letters, digits,
/// dots, dashes and underscores.
fn valid_key(key: &str) -> bool {
    (1..=64).contains(&key.len())
        && key
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
}

async fn list(State(state): State<SharedState>, user: CurrentUser) -> ApiResult<Json<Value>> {
    no_token(&user)?;
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT key, value FROM user_setting WHERE user_id = ? ORDER BY key")
            .bind(user.id)
            .fetch_all(&state.store.pool)
            .await?;
    let mut out = Map::new();
    for (k, v) in rows {
        // Stored by `set`, so always JSON; skip anything else.
        if let Ok(v) = serde_json::from_str(&v) {
            out.insert(k, v);
        }
    }
    Ok(Json(Value::Object(out)))
}

async fn set(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(key): Path<String>,
    Json(value): Json<Value>,
) -> ApiResult<StatusCode> {
    no_token(&user)?;
    if !valid_key(&key) {
        return Err(ApiError::bad_request(
            "a setting's name is 1 to 64 of a-z, 0-9, '.', '-' and '_'",
        ));
    }
    let text = value.to_string();
    if text.len() > MAX_VALUE {
        return Err(ApiError::bad_request(format!(
            "a setting's value may be at most {MAX_VALUE} bytes of JSON"
        )));
    }
    let mut tx = state.store.pool.begin_write().await?;
    let (count, has): (i64, bool) = sqlx::query_as(
        "SELECT count(*), coalesce(max(key = ?), 0) FROM user_setting WHERE user_id = ?",
    )
    .bind(&key)
    .bind(user.id)
    .fetch_one(&mut *tx)
    .await?;
    if !has && count >= MAX_SETTINGS {
        return Err(ApiError::conflict(format!(
            "a user may have at most {MAX_SETTINGS} settings"
        )));
    }
    sqlx::query(
        "INSERT INTO user_setting (user_id, key, value) VALUES (?, ?, ?) \
         ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, \
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
    )
    .bind(user.id)
    .bind(&key)
    .bind(&text)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(key): Path<String>,
) -> ApiResult<StatusCode> {
    no_token(&user)?;
    sqlx::query("DELETE FROM user_setting WHERE user_id = ? AND key = ?")
        .bind(user.id)
        .bind(&key)
        .execute(&state.store.pool)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::valid_key;

    #[test]
    fn keys_are_checked() {
        assert!(valid_key("checks.off"));
        assert!(valid_key("a-b_c.9"));
        assert!(!valid_key(""));
        assert!(!valid_key("Checks"));
        assert!(!valid_key("a/b"));
        assert!(!valid_key(&"a".repeat(65)));
    }
}
