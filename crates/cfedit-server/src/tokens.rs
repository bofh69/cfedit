//! API tokens, for sync agents and scripts.
//!
//! A user makes a token from their account (`POST /me/tokens`), names it,
//! and picks its scope: path patterns, each with the permissions the token
//! may use there (`read`, `edit`, `submit`, `review`, `commit`; never
//! `grant`). The token is shown once; only its SHA-256 is stored. It is
//! sent as `Authorization: Bearer cfe_…` and acts for its user, but only
//! where both the scope and the user's own rights allow, so a token never
//! gains what its user loses. Requests made with a token cannot administer
//! (even for an administrator), change the account, or make more tokens.
//! Tokens stop working when they expire, are revoked, or their user is
//! disabled or deleted.
//!
//! A token can instead be for one sync profile (`sync_profile`): it may
//! then only read that profile, its manifest and files, and report the
//! agent's status, and it goes when the profile does.
//!
//! Or a token can be for metrics (administrators only): it may only
//! `GET` `/metrics`, which in turn takes only such a token (see
//! [`metrics`]).

use crate::access::{Permission, ScopeRule, valid_pattern};
use crate::api::{ApiError, ApiResult, SharedState};
use crate::audit;
use crate::auth::{self, CurrentUser};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderValue, Method, StatusCode},
    routing::{delete, get},
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// Every token starts with this, so secret scanners can spot one.
pub const PREFIX: &str = "cfe_";
const MAX_TOKENS: i64 = 50;
const MAX_RULES: usize = 20;
const MAX_DAYS: u32 = 3650;

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/me/tokens", get(list).post(create))
        .route("/me/tokens/{id}", delete(revoke))
        .route("/users/{id}/tokens", delete(clear_for_user))
}

/// The token a request was made with.
#[derive(Debug)]
pub struct TokenUse {
    pub id: i64,
    pub scope: Vec<ScopeRule>,
    /// The token's user is an administrator: the scope then limits
    /// everything rather than the user's rules.
    pub user_is_admin: bool,
    /// The sync profile the token is for, if it is for one.
    pub sync_profile: Option<i64>,
    /// The token is for `/metrics` and nothing else.
    pub metrics: bool,
}

/// Whether a token for sync profile `profile` may make this request:
/// cfsync's calls on that profile, and nothing else. `path` is the API
/// path, with or without what comes before `/sync/`.
pub fn sync_call_allowed(profile: i64, method: &Method, path: &str) -> bool {
    let Some((before, rest)) = path.split_once("/sync/profiles/") else {
        return false;
    };
    if !(before.is_empty() || before.ends_with("/api/v1")) {
        return false;
    }
    let (id, call) = rest.split_once('/').unwrap_or((rest, ""));
    if id != profile.to_string() {
        return false;
    }
    match (method, call) {
        (&Method::GET, "" | "manifest" | "watch") => true,
        (&Method::POST, "blobs") => true,
        (&Method::PUT, "status") => true,
        (&Method::GET, blob) => blob
            .strip_prefix("blobs/")
            .is_some_and(|b| !b.is_empty() && !b.contains('/')),
        _ => false,
    }
}

fn invalid() -> ApiError {
    ApiError::new(
        StatusCode::UNAUTHORIZED,
        "the API token is not valid, has expired or was revoked",
    )
}

#[derive(sqlx::FromRow)]
struct AuthRow {
    token_id: i64,
    scope: String,
    sync_profile_id: Option<i64>,
    metrics: bool,
    id: i64,
    name: String,
    display_name: String,
    is_admin: bool,
}

/// The user an `Authorization: Bearer cfe_…` header acts for.
pub(crate) async fn authenticate(
    state: &SharedState,
    header: &HeaderValue,
    method: &Method,
    path: &str,
) -> ApiResult<CurrentUser> {
    let token = header
        .to_str()
        .ok()
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|t| t.starts_with(PREFIX) && t.len() == PREFIX.len() + 64)
        .ok_or_else(invalid)?;
    let row: Option<AuthRow> = sqlx::query_as(
        "SELECT t.id AS token_id, t.scope, t.sync_profile_id, t.metrics, u.id, u.name, u.display_name, u.is_admin \
         FROM api_token t JOIN user u ON u.id = t.user_id \
         WHERE t.token_hash = ? AND u.disabled = 0 \
         AND (t.expires_at IS NULL OR t.expires_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
    )
    .bind(crate::store::sha256_hex(token.as_bytes()))
    .fetch_optional(&state.store.pool)
    .await?;
    let row = row.ok_or_else(invalid)?;
    if let Some(p) = row.sync_profile_id
        && !sync_call_allowed(p, method, path)
    {
        return Err(ApiError::forbidden(format!(
            "this API token is for sync profile {p} only"
        )));
    }
    if row.metrics && !(matches!(*method, Method::GET | Method::HEAD) && path == "/metrics") {
        return Err(ApiError::forbidden("this API token is for metrics only"));
    }
    // A scope that no longer parses (edited by hand) allows nothing.
    let scope: Vec<ScopeRule> = serde_json::from_str(&row.scope).unwrap_or_default();
    // At most one write a minute per token.
    sqlx::query(
        "UPDATE api_token SET last_used_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') \
         WHERE id = ? AND (last_used_at IS NULL \
           OR last_used_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 minute'))",
    )
    .bind(row.token_id)
    .execute(&state.store.pool)
    .await?;
    Ok(CurrentUser {
        id: row.id,
        name: row.name,
        display_name: row.display_name,
        is_admin: false,
        csrf: None,
        session: None,
        fresh: false,
        token: Some(Arc::new(TokenUse {
            id: row.token_id,
            scope,
            user_is_admin: row.is_admin,
            sync_profile: row.sync_profile_id,
            metrics: row.metrics,
        })),
    })
}

/// Refuses requests made with an API token.
fn require_session(user: &CurrentUser) -> ApiResult<()> {
    if user.session.is_none() {
        return Err(ApiError::forbidden(
            "API tokens are managed from a signed-in browser",
        ));
    }
    Ok(())
}

#[derive(Serialize, sqlx::FromRow)]
struct TokenRow {
    id: i64,
    name: String,
    /// The scope as stored: JSON, written by [`create`].
    #[serde(serialize_with = "raw_json")]
    scope: String,
    /// The sync profile the token is for, if it is for one.
    sync_profile_id: Option<i64>,
    /// The token is for Prometheus metrics only.
    metrics: bool,
    created_at: String,
    expires_at: Option<String>,
    last_used_at: Option<String>,
}

fn raw_json<S: serde::Serializer>(json: &str, s: S) -> Result<S::Ok, S::Error> {
    let raw = serde_json::value::RawValue::from_string(json.to_string())
        .map_err(serde::ser::Error::custom)?;
    raw.serialize(s)
}

#[derive(Serialize)]
struct MyTokens {
    tokens: Vec<TokenRow>,
    /// The session may make tokens without confirming first.
    fresh: bool,
    has_password: bool,
    passkeys: i64,
}

async fn list(State(state): State<SharedState>, user: CurrentUser) -> ApiResult<Json<MyTokens>> {
    require_session(&user)?;
    let tokens: Vec<TokenRow> = sqlx::query_as(
        "SELECT id, name, scope, sync_profile_id, metrics, created_at, expires_at, last_used_at \
         FROM api_token WHERE user_id = ? ORDER BY id",
    )
    .bind(user.id)
    .fetch_all(&state.store.pool)
    .await?;
    let (has_password, passkeys): (bool, i64) = sqlx::query_as(
        "SELECT password_hash IS NOT NULL, \
         (SELECT count(*) FROM passkey WHERE user_id = user.id) FROM user WHERE id = ?",
    )
    .bind(user.id)
    .fetch_one(&state.store.pool)
    .await?;
    Ok(Json(MyTokens {
        tokens,
        fresh: user.fresh,
        has_password,
        passkeys,
    }))
}

#[derive(Deserialize)]
struct NewToken {
    name: String,
    /// Not needed for a sync profile's token, which may read only.
    #[serde(default)]
    scope: Vec<ScopeRule>,
    /// A sync profile of the user's: the token is for it alone.
    #[serde(default)]
    sync_profile: Option<i64>,
    /// For `/metrics` only (administrators); not with a sync profile.
    #[serde(default)]
    metrics: bool,
    /// Days until the token stops working; leave out for no end.
    expires_days: Option<u32>,
}

#[derive(Serialize)]
struct Created {
    /// The token itself, shown only now.
    token: String,
    #[serde(flatten)]
    info: TokenRow,
}

/// Checks a scope and puts it in a canonical form.
fn check_scope(scope: Vec<ScopeRule>) -> ApiResult<Vec<ScopeRule>> {
    if scope.is_empty() || scope.len() > MAX_RULES {
        return Err(ApiError::bad_request(format!(
            "a token needs 1 to {MAX_RULES} path patterns"
        )));
    }
    scope
        .into_iter()
        .map(|mut r| {
            r.pattern = r.pattern.trim().to_string();
            if !valid_pattern(&r.pattern) {
                return Err(ApiError::bad_request(format!(
                    "invalid pattern: {}",
                    r.pattern
                )));
            }
            r.permissions.sort();
            r.permissions.dedup();
            if r.permissions.is_empty() {
                return Err(ApiError::bad_request(format!(
                    "pick at least one permission for {}",
                    r.pattern
                )));
            }
            if r.permissions.contains(&Permission::Grant) {
                return Err(ApiError::bad_request(
                    "API tokens cannot have the grant permission",
                ));
            }
            Ok(r)
        })
        .collect()
}

/// Makes a token. Like adding a passkey, it needs a recent sign-in: a
/// token outlives the session, so a stolen session cookie must not be
/// enough to make one.
async fn create(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<NewToken>,
) -> ApiResult<(StatusCode, Json<Created>)> {
    require_session(&user)?;
    auth::require_fresh(&user)?;
    let name = req.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 100 || name.chars().any(char::is_control) {
        return Err(ApiError::bad_request(
            "give the token a name of at most 100 characters",
        ));
    }
    if req.metrics {
        if !user.is_admin {
            return Err(ApiError::forbidden(
                "only administrators can make a token for metrics",
            ));
        }
        if req.sync_profile.is_some() {
            return Err(ApiError::bad_request(
                "a token cannot be for both metrics and a sync profile",
            ));
        }
    }
    let scope = match req.sync_profile {
        _ if req.metrics => Vec::new(),
        Some(p) => {
            let owner: Option<i64> =
                sqlx::query_scalar("SELECT owner_id FROM sync_profile WHERE id = ?")
                    .bind(p)
                    .fetch_optional(&state.store.pool)
                    .await?;
            if owner != Some(user.id) {
                return Err(ApiError::bad_request(format!(
                    "no sync profile {p} of yours"
                )));
            }
            // Read only; the calls it may make limit it further.
            vec![ScopeRule {
                pattern: "**".into(),
                permissions: vec![Permission::Read],
            }]
        }
        None => check_scope(req.scope)?,
    };
    if req.expires_days.is_some_and(|d| d == 0 || d > MAX_DAYS) {
        return Err(ApiError::bad_request(format!(
            "a token can last 1 to {MAX_DAYS} days, or until revoked"
        )));
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM api_token WHERE user_id = ?")
        .bind(user.id)
        .fetch_one(&state.store.pool)
        .await?;
    if count >= MAX_TOKENS {
        return Err(ApiError::conflict(format!(
            "you already have {MAX_TOKENS} tokens; revoke some first"
        )));
    }
    let token = format!("{PREFIX}{}", auth::random_token());
    let info: TokenRow = sqlx::query_as(
        "INSERT INTO api_token (user_id, name, token_hash, scope, sync_profile_id, metrics, expires_at) \
         VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? IS NULL THEN NULL \
           ELSE strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+' || ? || ' days') END) \
         RETURNING id, name, scope, sync_profile_id, metrics, created_at, expires_at, last_used_at",
    )
    .bind(user.id)
    .bind(&name)
    .bind(crate::store::sha256_hex(token.as_bytes()))
    .bind(serde_json::to_string(&scope).expect("serialises"))
    .bind(req.sync_profile)
    .bind(req.metrics)
    .bind(req.expires_days)
    .bind(req.expires_days)
    .fetch_one(&state.store.pool)
    .await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "token_created",
        None,
        serde_json::json!({
            "id": info.id,
            "name": name,
            "scope": scope,
            "sync_profile": req.sync_profile,
            "metrics": req.metrics,
            "expires_at": info.expires_at,
        }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(Created { token, info })))
}

/// `GET /metrics`: Prometheus text, for a metrics token of an enabled
/// administrator. A session does not open it. Without accounts
/// (`single_user`) it is open, since tokens cannot be made there.
pub mod metrics {
    use super::*;
    use axum::{
        http::{HeaderMap, header},
        response::{IntoResponse, Response},
    };

    pub fn router(state: SharedState) -> Router {
        Router::new()
            .route("/metrics", get(serve))
            .with_state(state)
    }

    async fn serve(
        State(state): State<SharedState>,
        headers: HeaderMap,
        user: ApiResult<CurrentUser>,
    ) -> Response {
        if !headers.contains_key(header::AUTHORIZATION) {
            if state.single_user {
                return crate::metrics::render(&state).await;
            }
            let mut r = ApiError::new(
                StatusCode::UNAUTHORIZED,
                "metrics need an API token for metrics",
            )
            .into_response();
            r.headers_mut()
                .insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
            return r;
        }
        let user = match user {
            Ok(u) => u,
            Err(e) => return e.into_response(),
        };
        match &user.token {
            Some(t) if t.metrics && t.user_is_admin => crate::metrics::render(&state).await,
            Some(t) if t.metrics => {
                ApiError::forbidden("the token's user is no longer an administrator")
                    .into_response()
            }
            _ => ApiError::forbidden("/metrics needs an API token for metrics").into_response(),
        }
    }
}

/// Revokes one of the user's own tokens. It needs no recent sign-in:
/// taking access away is always allowed.
async fn revoke(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    require_session(&user)?;
    let name: Option<String> =
        sqlx::query_scalar("DELETE FROM api_token WHERE id = ? AND user_id = ? RETURNING name")
            .bind(id)
            .bind(user.id)
            .fetch_optional(&state.store.pool)
            .await?;
    let Some(name) = name else {
        return Err(ApiError::not_found("no such token"));
    };
    audit::record(
        &state.store.pool,
        Some(&user),
        "token_revoked",
        None,
        serde_json::json!({ "id": id, "name": name }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// Revokes all of a user's tokens (administrators).
async fn clear_for_user(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Json<serde_json::Value>> {
    if !user.is_admin {
        return Err(ApiError::forbidden("only administrators can do this"));
    }
    let target: Option<String> = sqlx::query_scalar("SELECT name FROM user WHERE id = ?")
        .bind(id)
        .fetch_optional(&state.store.pool)
        .await?;
    let Some(target) = target else {
        return Err(ApiError::not_found("no such user"));
    };
    let n = sqlx::query("DELETE FROM api_token WHERE user_id = ?")
        .bind(id)
        .execute(&state.store.pool)
        .await?
        .rows_affected();
    audit::record(
        &state.store.pool,
        Some(&user),
        "tokens_revoked",
        None,
        serde_json::json!({ "user": target, "count": n }),
    )
    .await;
    Ok(Json(serde_json::json!({ "revoked": n })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(pattern: &str, ps: &[Permission]) -> ScopeRule {
        ScopeRule {
            pattern: pattern.into(),
            permissions: ps.to_vec(),
        }
    }

    #[test]
    fn scopes_are_checked() {
        use Permission::*;
        let s = check_scope(vec![rule(" maps/** ", &[Edit, Read, Read])])
            .ok()
            .unwrap();
        assert_eq!(s, vec![rule("maps/**", &[Read, Edit])]);
        assert!(check_scope(vec![]).is_err());
        assert!(check_scope(vec![rule("maps/**", &[])]).is_err());
        assert!(check_scope(vec![rule("maps/**", &[Grant])]).is_err());
        assert!(check_scope(vec![rule("../x", &[Read])]).is_err());
        assert!(check_scope(vec![rule("maps/**", &[Read]); 21]).is_err());
    }
}
