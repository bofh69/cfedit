//! Accounts and sign-in: local passwords (argon2id), session cookies with a
//! CSRF token, one-time setup links for invitations and password resets,
//! and the [`CurrentUser`] extractor every handler uses.
//!
//! In single-user mode (`single_user = true`) a request without a session
//! acts as the built-in administrator, user 1, as before accounts existed.

use crate::access::{self, Access, Permission};
use crate::api::{ApiError, ApiResult, SharedState};
use crate::audit;
use crate::store::BeginWrite;
use argon2::password_hash::{PasswordHasher, PasswordVerifier, phc::PasswordHash};
use axum::{
    Json, Router,
    extract::{FromRequestParts, Query, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::collections::HashMap;
use std::time::{Duration, Instant};

pub const COOKIE: &str = "crossfire_creator_session";
pub const CSRF_HEADER: &str = "x-csrf-token";
/// How long a sign-in lasts.
const SESSION_DAYS: i64 = 14;
/// How long an invitation or reset link works.
pub const SETUP_DAYS: i64 = 7;
const MIN_PASSWORD: usize = 8;
const MAX_PASSWORD: usize = 1024;
/// How long a wrong password counts towards the delay on the next.
const FAILURE_WINDOW: Duration = Duration::from_secs(15 * 60);
/// The longest a wrong password's answer is held back.
const MAX_FAILURE_DELAY: Duration = Duration::from_secs(30);
/// How long after signing in (or confirming the password) a session may
/// add or remove passkeys and remove the password.
pub const FRESH_MINUTES: i64 = 10;

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/auth/me", get(me))
        .route("/auth/setup", post(setup))
        .route(
            "/auth/password",
            post(change_password).delete(remove_password),
        )
        .route("/auth/confirm", post(confirm))
        .route("/auth/permissions", get(my_permissions))
        .route("/auth/git", get(git_identity).put(set_git_identity))
}

/// The user a request acts for.
#[derive(Debug, Clone)]
pub struct CurrentUser {
    pub id: i64,
    pub name: String,
    pub display_name: String,
    pub is_admin: bool,
    /// The session's CSRF token; `None` for the single-user fallback.
    pub csrf: Option<String>,
    /// SHA-256 of the session token; `None` for the single-user fallback.
    pub session: Option<String>,
    /// The session signed in, or confirmed the password, within
    /// [`FRESH_MINUTES`].
    pub fresh: bool,
    /// Set when the request came with an API token instead of a session.
    /// `is_admin` is then false, so administration is refused, and
    /// [`CurrentUser::access`] is limited to the token's scope.
    pub token: Option<std::sync::Arc<crate::tokens::TokenUse>>,
}

impl CurrentUser {
    /// The rules that decide what this user may do.
    pub async fn access(&self, state: &SharedState) -> ApiResult<Access> {
        if let Some(t) = &self.token {
            let base = if t.user_is_admin {
                Access::admin()
            } else {
                access::load(&state.store.pool, self.id, false).await?
            };
            return Ok(base.limited_to(t.scope.clone()));
        }
        if self.is_admin {
            return Ok(Access::admin());
        }
        Ok(access::load(&state.store.pool, self.id, false).await?)
    }

    /// Refuses unless the user has `permission` on `path`. A missing
    /// `read` answers 404, so files the user may not see do not show.
    pub async fn require(
        &self,
        state: &SharedState,
        path: &str,
        permission: Permission,
    ) -> ApiResult<Access> {
        let access = self.access(state).await?;
        require(&access, path, permission)?;
        Ok(access)
    }
}

/// See [`CurrentUser::require`].
pub fn require(access: &Access, path: &str, permission: Permission) -> ApiResult<()> {
    if !access.can(path, Permission::Read) {
        return Err(ApiError::not_found("not found"));
    }
    if !access.can(path, permission) {
        return Err(ApiError::forbidden(format!(
            "you do not have {} access to {path}",
            permission.name()
        )));
    }
    Ok(())
}

pub fn unauthorized() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "sign in first")
}

fn session_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|c| c.trim().strip_prefix(COOKIE)?.strip_prefix('='))
        .filter(|t| !t.is_empty())
}

#[derive(sqlx::FromRow)]
struct SessionRow {
    id: i64,
    name: String,
    display_name: String,
    is_admin: bool,
    csrf: String,
    fresh: bool,
}

/// Compares secrets in time that does not depend on where they differ.
pub(crate) fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

impl FromRequestParts<SharedState> for CurrentUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &SharedState) -> ApiResult<Self> {
        // An API token, when sent, is the only thing that counts: a wrong
        // one is refused rather than falling back to a session.
        if let Some(header) = parts.headers.get(header::AUTHORIZATION) {
            return crate::tokens::authenticate(state, header, &parts.method, parts.uri.path())
                .await;
        }
        if let Some(token) = session_token(&parts.headers) {
            let hash = crate::store::sha256_hex(token.as_bytes());
            let row: Option<SessionRow> = sqlx::query_as(
                "SELECT u.id, u.name, u.display_name, u.is_admin, s.csrf, \
                 coalesce(s.authenticated_at, s.created_at) \
                   > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?) AS fresh \
                 FROM session s JOIN user u ON u.id = s.user_id \
                 WHERE s.token_hash = ? AND u.disabled = 0 \
                 AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
            )
            .bind(format!("-{FRESH_MINUTES} minutes"))
            .bind(&hash)
            .fetch_optional(&state.store.pool)
            .await?;
            if let Some(row) = row {
                let safe = matches!(parts.method, Method::GET | Method::HEAD | Method::OPTIONS);
                if !safe {
                    let sent = parts
                        .headers
                        .get(CSRF_HEADER)
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("");
                    if !same_secret(sent, &row.csrf) {
                        return Err(ApiError::forbidden(
                            "missing or wrong CSRF token; reload the page",
                        ));
                    }
                }
                return Ok(CurrentUser {
                    id: row.id,
                    name: row.name,
                    display_name: row.display_name,
                    is_admin: row.is_admin,
                    csrf: Some(row.csrf),
                    session: Some(hash),
                    fresh: row.fresh,
                    token: None,
                });
            }
        }
        if state.single_user {
            let (name, display_name): (String, String) =
                sqlx::query_as("SELECT name, display_name FROM user WHERE id = 1")
                    .fetch_one(&state.store.pool)
                    .await?;
            return Ok(CurrentUser {
                id: 1,
                name,
                display_name,
                is_admin: true,
                csrf: None,
                session: None,
                fresh: true,
                token: None,
            });
        }
        Err(unauthorized())
    }
}

/// 32 random bytes as hex.
pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system random source works");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Hashes a password with argon2id, off the async workers.
pub async fn hash_password(password: &str) -> ApiResult<String> {
    let password = password.to_string();
    tokio::task::spawn_blocking(move || {
        let mut salt = [0u8; 16];
        getrandom::fill(&mut salt).expect("the system random source works");
        argon2::Argon2::default()
            .hash_password_with_salt(password.as_bytes(), &salt)
            .map(|h| h.to_string())
    })
    .await
    .map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

/// Checks a password against a stored hash; with no hash, still does the
/// work, so the time taken does not tell whether the user exists.
async fn verify_password(password: &str, hash: Option<String>) -> bool {
    static DUMMY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    let password = password.to_string();
    tokio::task::spawn_blocking(move || {
        let known = hash.is_some();
        let hash = hash.unwrap_or_else(|| {
            DUMMY
                .get_or_init(|| {
                    argon2::Argon2::default()
                        .hash_password_with_salt(b"no such user", &[7u8; 16])
                        .expect("hashing works")
                        .to_string()
                })
                .clone()
        });
        let ok = PasswordHash::new(&hash).is_ok_and(|h| {
            argon2::Argon2::default()
                .verify_password(password.as_bytes(), &h)
                .is_ok()
        });
        known && ok
    })
    .await
    .unwrap_or(false)
}

fn check_password(password: &str) -> ApiResult<()> {
    let n = password.chars().count();
    if n < MIN_PASSWORD {
        return Err(ApiError::bad_request(
            "the password must be at least 8 characters",
        ));
    }
    if password.len() > MAX_PASSWORD {
        return Err(ApiError::bad_request("the password is too long"));
    }
    Ok(())
}

/// Sets a user's password and ends their other sessions.
pub async fn set_password(pool: &SqlitePool, user_id: i64, password: &str) -> ApiResult<()> {
    check_password(password)?;
    let hash = hash_password(password).await?;
    let mut tx = pool.begin_write().await?;
    sqlx::query(
        "UPDATE user SET password_hash = ?, setup_token_hash = NULL, setup_expires_at = NULL \
         WHERE id = ?",
    )
    .bind(hash)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM session WHERE user_id = ?")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Makes a one-time setup token for a user, replacing any earlier one.
/// The user follows `#setup=<token>` to choose a password.
pub async fn issue_setup_token(pool: &SqlitePool, user_id: i64) -> sqlx::Result<String> {
    let token = random_token();
    sqlx::query(
        "UPDATE user SET setup_token_hash = ?, \
         setup_expires_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?) WHERE id = ?",
    )
    .bind(crate::store::sha256_hex(token.as_bytes()))
    .bind(format!("+{SETUP_DAYS} days"))
    .bind(user_id)
    .execute(pool)
    .await?;
    Ok(token)
}

/// In multi-user mode, makes sure an administrator can sign in: when none
/// has a password, prints a setup link for the first one (creating an
/// `admin` user if there is no administrator at all).
pub async fn bootstrap(pool: &SqlitePool, base_url: &str) -> anyhow::Result<()> {
    let ready: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM user WHERE is_admin = 1 AND disabled = 0 \
         AND (password_hash IS NOT NULL \
              OR EXISTS (SELECT 1 FROM passkey WHERE user_id = user.id) \
              OR EXISTS (SELECT 1 FROM oidc_identity WHERE user_id = user.id))",
    )
    .fetch_one(pool)
    .await?;
    if ready > 0 {
        return Ok(());
    }
    let existing: Option<i64> = sqlx::query_scalar(
        "SELECT id FROM user WHERE is_admin = 1 AND disabled = 0 ORDER BY id LIMIT 1",
    )
    .fetch_optional(pool)
    .await?;
    let id = match existing {
        Some(id) => id,
        None => {
            sqlx::query_scalar(
                "INSERT INTO user (name, display_name, is_admin) \
                 VALUES ('admin', 'Administrator', 1) \
                 ON CONFLICT (name) DO UPDATE SET is_admin = 1, disabled = 0 RETURNING id",
            )
            .fetch_one(pool)
            .await?
        }
    };
    let token = issue_setup_token(pool, id).await?;
    let name: String = sqlx::query_scalar("SELECT name FROM user WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await?;
    tracing::warn!(
        "no administrator can sign in yet; set a password for user `{name}` within \
         {SETUP_DAYS} days at {base_url}/#setup={token}"
    );
    Ok(())
}

/// A new session's cookie, CSRF token and token hash.
pub(crate) struct NewSession {
    pub cookie: HeaderValue,
    pub csrf: String,
    pub hash: String,
}

/// Starts a session for a user.
pub(crate) async fn start_session(state: &SharedState, user_id: i64) -> ApiResult<NewSession> {
    let token = random_token();
    let csrf = random_token();
    let hash = crate::store::sha256_hex(token.as_bytes());
    sqlx::query(
        "INSERT INTO session (token_hash, user_id, csrf, expires_at, authenticated_at) \
         VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?), \
         strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))",
    )
    .bind(&hash)
    .bind(user_id)
    .bind(&csrf)
    .bind(format!("+{SESSION_DAYS} days"))
    .execute(&state.store.pool)
    .await?;
    // Old sessions go as new ones start.
    sqlx::query("DELETE FROM session WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now')")
        .execute(&state.store.pool)
        .await?;
    let cookie = cookie(state, &token, SESSION_DAYS * 24 * 3600);
    Ok(NewSession { cookie, csrf, hash })
}

/// Signs a user in: starts a session and answers with its cookie and the
/// user, as every way of signing in does.
pub(crate) async fn signed_in(
    state: &SharedState,
    id: i64,
    name: String,
    display_name: String,
    is_admin: bool,
    action: &str,
    details: serde_json::Value,
) -> ApiResult<Response> {
    let s = start_session(state, id).await?;
    let user = CurrentUser {
        id,
        name,
        display_name,
        is_admin,
        csrf: Some(s.csrf),
        session: Some(s.hash),
        fresh: true,
        token: None,
    };
    audit::record(&state.store.pool, Some(&user), action, None, details).await;
    let me = me_for(state, user).await?;
    Ok(([(header::SET_COOKIE, s.cookie)], Json(me)).into_response())
}

fn cookie(state: &SharedState, value: &str, max_age: i64) -> HeaderValue {
    let secure = if state.secure_cookies { "; Secure" } else { "" };
    HeaderValue::from_str(&format!(
        "{COOKIE}={value}; Path={}/; HttpOnly; SameSite=Strict; Max-Age={max_age}{secure}",
        state.base_path
    ))
    .expect("cookie values are ASCII")
}

/// What the client needs to know about who is signed in.
#[derive(Serialize)]
pub struct Me {
    pub id: i64,
    pub name: String,
    pub display_name: String,
    pub is_admin: bool,
    /// Send this in the `X-CSRF-Token` header with every change.
    pub csrf: Option<String>,
    /// The server runs without accounts.
    pub single_user: bool,
    /// Whether the user may change some grants (shows the grants screen).
    pub can_grant: bool,
    /// Whether the user has a password (or signs in with passkeys only).
    pub has_password: bool,
}

pub(crate) async fn me_for(state: &SharedState, user: CurrentUser) -> ApiResult<Me> {
    let can_grant = user.access(state).await?.grants_anything();
    let has_password: bool =
        sqlx::query_scalar("SELECT password_hash IS NOT NULL FROM user WHERE id = ?")
            .bind(user.id)
            .fetch_one(&state.store.pool)
            .await?;
    Ok(Me {
        has_password,
        id: user.id,
        name: user.name,
        display_name: user.display_name,
        is_admin: user.is_admin,
        csrf: user.csrf,
        single_user: state.single_user,
        can_grant,
    })
}

async fn me(State(state): State<SharedState>, user: CurrentUser) -> ApiResult<Json<Me>> {
    Ok(Json(me_for(&state, user).await?))
}

/// The name and e-mail address in the commit trailers that credit the
/// user (`Co-authored-by`, `Reviewed-by`).
#[derive(Serialize, Deserialize, sqlx::FromRow)]
struct GitIdentity {
    #[serde(default)]
    git_name: Option<String>,
    #[serde(default)]
    git_email: Option<String>,
}

async fn git_identity(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<GitIdentity>> {
    Ok(Json(
        sqlx::query_as("SELECT git_name, git_email FROM user WHERE id = ?")
            .bind(user.id)
            .fetch_one(&state.store.pool)
            .await?,
    ))
}

/// A trimmed value, or `None` when blank.
fn blank(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// Sets the user's own git name and e-mail. An e-mail address they change
/// is no longer trusted to link sign-ins with providers.
async fn set_git_identity(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<GitIdentity>,
) -> ApiResult<Json<GitIdentity>> {
    let (name, email) = (blank(req.git_name), blank(req.git_email));
    let bad = |s: &str| s.len() > 200 || s.chars().any(|c| c.is_control() || c == '<' || c == '>');
    if name.as_deref().is_some_and(bad) {
        return Err(ApiError::bad_request(
            "the git name is too long or has control characters, '<' or '>'",
        ));
    }
    if let Some(e) = &email
        && (bad(e) || e.contains(char::is_whitespace) || !e.contains('@'))
    {
        return Err(ApiError::bad_request(
            "the git e-mail must be an address such as name@example.org",
        ));
    }
    let before: Option<String> = sqlx::query_scalar("SELECT git_email FROM user WHERE id = ?")
        .bind(user.id)
        .fetch_one(&state.store.pool)
        .await?;
    // Changed by the user: no longer what an administrator set.
    let same = before.as_deref().map(str::to_lowercase) == email.as_deref().map(str::to_lowercase);
    sqlx::query(
        "UPDATE user SET git_name = ?, git_email = ?, \
         git_email_trusted = CASE WHEN ? THEN git_email_trusted ELSE 0 END WHERE id = ?",
    )
    .bind(&name)
    .bind(&email)
    .bind(same)
    .bind(user.id)
    .execute(&state.store.pool)
    .await?;
    crate::audit::record(
        &state.store.pool,
        Some(&user),
        "git_identity_changed",
        None,
        serde_json::json!({ "user": user.name, "git_name": name, "git_email": email }),
    )
    .await;
    Ok(Json(GitIdentity {
        git_name: name,
        git_email: email,
    }))
}

#[derive(Deserialize)]
struct Login {
    name: String,
    password: String,
}

#[derive(sqlx::FromRow)]
pub(crate) struct LoginRow {
    pub id: i64,
    pub name: String,
    pub display_name: String,
    pub is_admin: bool,
    pub disabled: bool,
    pub password_hash: Option<String>,
}

/// How long to hold back the answer to the `n`th wrong password for a
/// name within [`FAILURE_WINDOW`]: 1 s, doubling each time, at most
/// [`MAX_FAILURE_DELAY`].
fn failure_delay(n: usize) -> Duration {
    let exp = n.saturating_sub(1).min(16) as u32;
    Duration::from_secs(1 << exp).min(MAX_FAILURE_DELAY)
}

/// Wrong passwords per user name. Each wrong password's answer is held
/// back longer than the one before, which slows guessing; the right
/// password is never held back, so nobody can lock a user out.
#[derive(Default)]
pub struct LoginFailures(std::sync::Mutex<HashMap<String, Vec<Instant>>>);

impl LoginFailures {
    /// Counts a wrong password for `name` and waits as long as
    /// [`failure_delay`] says for how many there were.
    pub(crate) async fn failed(&self, name: &str) {
        let n = {
            let mut map = self.0.lock().expect("not poisoned");
            let now = Instant::now();
            map.retain(|_, v| {
                v.retain(|t| now.duration_since(*t) < FAILURE_WINDOW);
                !v.is_empty()
            });
            let v = map.entry(name.to_string()).or_default();
            v.push(now);
            v.len()
        };
        tokio::time::sleep(failure_delay(n)).await;
    }
    pub(crate) fn clear(&self, name: &str) {
        self.0.lock().expect("not poisoned").remove(name);
    }
}

async fn login(State(state): State<SharedState>, Json(req): Json<Login>) -> ApiResult<Response> {
    let key = req.name.trim().to_lowercase();
    if key.is_empty() || key.len() > 200 || req.password.len() > MAX_PASSWORD {
        return Err(ApiError::bad_request("enter a user name and password"));
    }
    let row: Option<LoginRow> = sqlx::query_as(
        "SELECT id, name, display_name, is_admin, disabled, password_hash \
         FROM user WHERE name = ? COLLATE NOCASE",
    )
    .bind(req.name.trim())
    .fetch_optional(&state.store.pool)
    .await?;
    let hash = row.as_ref().and_then(|r| r.password_hash.clone());
    let ok = verify_password(&req.password, hash).await;
    let Some(row) = row.filter(|r| ok && !r.disabled) else {
        if !ok {
            state.login_failures.failed(&key).await;
        }
        audit::record(
            &state.store.pool,
            None,
            "login_failed",
            None,
            serde_json::json!({ "name": req.name.trim() }),
        )
        .await;
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "wrong user name or password",
        ));
    };
    state.login_failures.clear(&key);
    signed_in(
        &state,
        row.id,
        row.name,
        row.display_name,
        row.is_admin,
        "login",
        serde_json::json!({}),
    )
    .await
}

async fn logout(
    State(state): State<SharedState>,
    headers: HeaderMap,
    user: CurrentUser,
) -> ApiResult<Response> {
    if let Some(token) = session_token(&headers) {
        sqlx::query("DELETE FROM session WHERE token_hash = ?")
            .bind(crate::store::sha256_hex(token.as_bytes()))
            .execute(&state.store.pool)
            .await?;
        audit::record(
            &state.store.pool,
            Some(&user),
            "logout",
            None,
            serde_json::json!({}),
        )
        .await;
    }
    Ok((
        StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, cookie(&state, "", 0))],
    )
        .into_response())
}

#[derive(Deserialize)]
struct Setup {
    token: String,
    password: String,
}

/// The user an unused, unexpired invitation or reset link belongs to.
pub(crate) async fn setup_user(pool: &SqlitePool, token: &str) -> ApiResult<LoginRow> {
    if token.len() != 64 {
        return Err(ApiError::bad_request("this link is not valid"));
    }
    let row: Option<LoginRow> = sqlx::query_as(
        "SELECT id, name, display_name, is_admin, disabled, password_hash FROM user \
         WHERE setup_token_hash = ? AND disabled = 0 \
         AND setup_expires_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
    )
    .bind(crate::store::sha256_hex(token.as_bytes()))
    .fetch_optional(pool)
    .await?;
    row.ok_or_else(|| {
        ApiError::new(
            StatusCode::GONE,
            "this link has expired or was already used; ask an administrator for a new one",
        )
    })
}

/// Uses up a setup link, so two requests racing with the same link cannot
/// both use it.
pub(crate) async fn claim_setup_token(
    conn: impl sqlx::SqliteExecutor<'_>,
    user_id: i64,
    token: &str,
) -> ApiResult<()> {
    let done = sqlx::query(
        "UPDATE user SET setup_token_hash = NULL, setup_expires_at = NULL \
         WHERE id = ? AND setup_token_hash = ?",
    )
    .bind(user_id)
    .bind(crate::store::sha256_hex(token.as_bytes()))
    .execute(conn)
    .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(
            StatusCode::GONE,
            "this link was already used; ask an administrator for a new one",
        ));
    }
    Ok(())
}

/// Follows an invitation or reset link: sets the password and signs in.
async fn setup(State(state): State<SharedState>, Json(req): Json<Setup>) -> ApiResult<Response> {
    check_password(&req.password)?;
    let row = setup_user(&state.store.pool, &req.token).await?;
    let hash = hash_password(&req.password).await?;
    // Using up the link and setting the password go together, so a
    // request racing with this one either finds the link used or the
    // password set.
    let mut tx = state.store.pool.begin_write().await?;
    claim_setup_token(&mut *tx, row.id, &req.token).await?;
    sqlx::query("UPDATE user SET password_hash = ? WHERE id = ?")
        .bind(hash)
        .bind(row.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM session WHERE user_id = ?")
        .bind(row.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    signed_in(
        &state,
        row.id,
        row.name,
        row.display_name,
        row.is_admin,
        "password_set",
        serde_json::json!({ "via": "setup link" }),
    )
    .await
}

#[derive(Deserialize)]
struct ChangePassword {
    #[serde(default)]
    current: String,
    new: String,
}

/// Changes the user's own password; other sessions end, this one goes on.
/// A user who signs in with passkeys only sets one without `current`, from
/// a recent sign-in.
async fn change_password(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<ChangePassword>,
) -> ApiResult<Response> {
    if user.csrf.is_none() {
        return Err(ApiError::bad_request("sign in to change a password"));
    }
    let hash: Option<String> = sqlx::query_scalar("SELECT password_hash FROM user WHERE id = ?")
        .bind(user.id)
        .fetch_one(&state.store.pool)
        .await?;
    if hash.is_none() {
        require_fresh(&user)?;
    } else if !verify_password(&req.current, hash).await {
        return Err(ApiError::forbidden("the current password is wrong"));
    }
    set_password(&state.store.pool, user.id, &req.new).await?;
    signed_in(
        &state,
        user.id,
        user.name,
        user.display_name,
        user.is_admin,
        "password_set",
        serde_json::json!({ "via": "change" }),
    )
    .await
}

#[derive(Deserialize)]
struct Confirm {
    password: String,
}

/// Confirms the signed-in user's password, so for the next
/// [`FRESH_MINUTES`] the session may add or remove passkeys and remove the
/// password. (A user without a password signs in again with a passkey.)
async fn confirm(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<Confirm>,
) -> ApiResult<StatusCode> {
    let Some(session) = &user.session else {
        return Err(ApiError::bad_request("sign in first"));
    };
    let key = user.name.to_lowercase();
    let hash: Option<String> = sqlx::query_scalar("SELECT password_hash FROM user WHERE id = ?")
        .bind(user.id)
        .fetch_one(&state.store.pool)
        .await?;
    if req.password.len() > MAX_PASSWORD || !verify_password(&req.password, hash).await {
        state.login_failures.failed(&key).await;
        audit::record(
            &state.store.pool,
            Some(&user),
            "login_failed",
            None,
            serde_json::json!({ "name": user.name, "via": "confirm" }),
        )
        .await;
        return Err(ApiError::forbidden("the password is wrong"));
    }
    sqlx::query(
        "UPDATE session SET authenticated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') \
         WHERE token_hash = ?",
    )
    .bind(session)
    .execute(&state.store.pool)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Refuses unless the session signed in or confirmed the password within
/// [`FRESH_MINUTES`].
pub(crate) fn require_fresh(user: &CurrentUser) -> ApiResult<()> {
    if user.fresh {
        Ok(())
    } else {
        Err(ApiError::forbidden(
            "confirm it is you first: enter your password, or sign in again",
        ))
    }
}

/// Removes the user's own password, once they have a passkey to sign in
/// with instead.
async fn remove_password(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<StatusCode> {
    if user.session.is_none() {
        return Err(ApiError::bad_request("sign in to remove a password"));
    }
    require_fresh(&user)?;
    let others: i64 = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM passkey WHERE user_id = ?1) \
              + (SELECT count(*) FROM oidc_identity WHERE user_id = ?1)",
    )
    .bind(user.id)
    .fetch_one(&state.store.pool)
    .await?;
    if others == 0 {
        return Err(ApiError::conflict(
            "add a passkey or link an account before removing your password; \
             it is your only way to sign in",
        ));
    }
    sqlx::query("UPDATE user SET password_hash = NULL WHERE id = ?")
        .bind(user.id)
        .execute(&state.store.pool)
        .await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "password_removed",
        None,
        serde_json::json!({}),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct PathQuery {
    path: String,
}

#[derive(Serialize)]
struct MyPermissions {
    path: String,
    permissions: Vec<Permission>,
}

/// The current user's permissions on one path, so the client can hide
/// what the user cannot do (the server checks again on every request).
async fn my_permissions(
    State(state): State<SharedState>,
    user: CurrentUser,
    Query(q): Query<PathQuery>,
) -> ApiResult<Json<MyPermissions>> {
    if !crate::paths::valid_path(&q.path) {
        return Err(ApiError::bad_request("invalid path"));
    }
    let access = user.access(&state).await?;
    Ok(Json(MyPermissions {
        permissions: access.permissions(&q.path),
        path: q.path,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrong_passwords_wait_longer_each_time() {
        let secs: Vec<u64> = (1..=8).map(|n| failure_delay(n).as_secs()).collect();
        assert_eq!(secs, [1, 2, 4, 8, 16, 30, 30, 30]);
        assert_eq!(failure_delay(usize::MAX), MAX_FAILURE_DELAY);
    }

    #[test]
    fn finds_the_session_cookie() {
        let mut h = HeaderMap::new();
        h.insert(
            header::COOKIE,
            HeaderValue::from_static("a=1; crossfire_creator_session=abc; b=2"),
        );
        assert_eq!(session_token(&h), Some("abc"));
        let mut h = HeaderMap::new();
        h.insert(
            header::COOKIE,
            HeaderValue::from_static("crossfire_creator_sessionx=1"),
        );
        assert_eq!(session_token(&h), None);
    }

    #[tokio::test]
    async fn passwords_verify() {
        let hash = hash_password("correct horse").await.ok().unwrap();
        assert!(hash.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"));
        assert!(verify_password("correct horse", Some(hash.clone())).await);
        assert!(!verify_password("wrong", Some(hash)).await);
        assert!(!verify_password("anything", None).await);
    }

    /// Stored passwords must go on working when argon2 is updated: this
    /// hash was made with argon2 0.5.
    #[tokio::test]
    async fn old_hashes_verify() {
        let hash = "$argon2id$v=19$m=19456,t=2,p=1$YW4gb2xkIHRlc3Qgc2FsdA$\
                    rnEevUm4GbG/dWzdrHPBb9jZErI2UF1TL8+OcA3iDGs";
        assert!(verify_password("correct horse", Some(hash.into())).await);
        assert!(!verify_password("wrong", Some(hash.into())).await);
    }

    #[test]
    fn secrets_compare() {
        assert!(same_secret("abc", "abc"));
        assert!(!same_secret("abc", "abd"));
        assert!(!same_secret("abc", "ab"));
    }
}
