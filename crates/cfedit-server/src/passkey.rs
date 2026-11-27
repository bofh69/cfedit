//! Passkeys (WebAuthn): registering them, signing in with them (with
//! discoverable credentials, so no user name is needed), finishing an
//! invitation with one, renaming and removing them.
//!
//! Every ceremony is two requests: `…/options` returns a challenge and a
//! `challenge_id`, and the browser's signed answer comes back with that id.
//! The ceremony state stays in memory, is used once and expires after
//! [`CEREMONY_TTL`].
//!
//! Passkeys need `public_url` to have a host name (not an IP address);
//! the relying party is that host, and only its origin is accepted (any
//! port for `localhost`, for development servers).

use crate::api::{ApiError, ApiResult, SharedState, bad_request};
use crate::audit;
use crate::auth::{self, CurrentUser, MAX_FAILURES};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    response::Response,
    routing::{get, patch, post},
};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use webauthn_rs::prelude::*;

/// How long the browser has to answer a challenge.
const CEREMONY_TTL: Duration = Duration::from_secs(5 * 60);
/// Ceremonies kept at once; more are refused until some expire.
const MAX_CEREMONIES: usize = 10_000;
const MAX_NAME: usize = 100;

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/auth/passkey/options", post(login_options))
        .route("/auth/passkey/login", post(login))
        .route("/auth/setup/passkey/options", post(setup_options))
        .route("/auth/setup/passkey", post(setup))
        .route("/me/passkeys", get(list).post(register))
        .route("/me/passkeys/options", post(register_options))
        .route("/me/passkeys/{id}", patch(rename).delete(remove))
}

enum Ceremony {
    Register {
        user_id: i64,
        state: PasskeyRegistration,
    },
    Login(DiscoverableAuthentication),
}

/// The WebAuthn relying party and the ceremonies in progress.
pub struct Passkeys {
    webauthn: Option<Webauthn>,
    ceremonies: Mutex<HashMap<String, (Instant, Ceremony)>>,
}

impl Passkeys {
    /// Passkeys for a site served at `public_url`; turned off (with a
    /// note in the log) when the URL has no host name.
    pub fn new(public_url: &str) -> Self {
        let webauthn = Url::parse(public_url).ok().and_then(|url| {
            let host = url.domain()?.to_string();
            WebauthnBuilder::new(&host, &url)
                .ok()?
                .rp_name("cfedit")
                .allow_any_port(host == "localhost")
                .build()
                .ok()
        });
        if webauthn.is_none() {
            tracing::info!(
                "passkeys are off: public_url ({public_url}) needs a host name, \
                 such as https://cfedit.example.org or http://localhost:8080"
            );
        }
        Passkeys {
            webauthn,
            ceremonies: Default::default(),
        }
    }

    fn webauthn(&self) -> ApiResult<&Webauthn> {
        self.webauthn.as_ref().ok_or_else(|| {
            ApiError::new(
                StatusCode::NOT_FOUND,
                "passkeys are not set up on this server",
            )
        })
    }

    fn put(&self, ceremony: Ceremony) -> ApiResult<String> {
        let mut map = self.ceremonies.lock().expect("not poisoned");
        let now = Instant::now();
        map.retain(|_, (t, _)| now.duration_since(*t) < CEREMONY_TTL);
        if map.len() >= MAX_CEREMONIES {
            return Err(ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "too many passkey sign-ins at once; try again in a few minutes",
            ));
        }
        let id = auth::random_token();
        map.insert(id.clone(), (now, ceremony));
        Ok(id)
    }

    fn take(&self, id: &str) -> ApiResult<Ceremony> {
        let mut map = self.ceremonies.lock().expect("not poisoned");
        map.remove(id)
            .filter(|(t, _)| t.elapsed() < CEREMONY_TTL)
            .map(|(_, c)| c)
            .ok_or_else(|| {
                ApiError::new(StatusCode::GONE, "the passkey request expired; try again")
            })
    }
}

fn cred_id_text(id: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(id)
}

fn check_name(name: &str) -> ApiResult<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME {
        return Err(bad_request(
            "give the passkey a name of up to 100 characters",
        ));
    }
    Ok(name.to_string())
}

#[derive(Serialize)]
struct Challenge {
    challenge_id: String,
    /// Give this to `navigator.credentials.create()` or `.get()` (after
    /// decoding the base64url fields).
    options: Value,
}

// ── Signing in ──────────────────────────────────────────────────────────

/// Starts a passkey sign-in: a challenge any of the site's passkeys can
/// answer. Also used for autofill (conditional mediation).
async fn login_options(State(state): State<SharedState>) -> ApiResult<Json<Challenge>> {
    let (rcr, ceremony) = state
        .passkeys
        .webauthn()?
        .start_discoverable_authentication()
        .map_err(webauthn_failed)?;
    let mut options = serde_json::to_value(rcr).map_err(internal)?;
    // The client decides whether to use autofill or a button.
    if let Some(o) = options.as_object_mut() {
        o.remove("mediation");
    }
    let challenge_id = state.passkeys.put(Ceremony::Login(ceremony))?;
    Ok(Json(Challenge {
        challenge_id,
        options,
    }))
}

#[derive(Deserialize)]
struct Login {
    challenge_id: String,
    credential: PublicKeyCredential,
}

#[derive(sqlx::FromRow)]
struct PasskeyRow {
    id: i64,
    user_id: i64,
    name: String,
    data: String,
}

#[derive(sqlx::FromRow)]
struct UserRow {
    id: i64,
    name: String,
    display_name: String,
    is_admin: bool,
    disabled: bool,
}

async fn login(State(state): State<SharedState>, Json(req): Json<Login>) -> ApiResult<Response> {
    let webauthn = state.passkeys.webauthn()?;
    let Ceremony::Login(ceremony) = state.passkeys.take(&req.challenge_id)? else {
        return Err(bad_request("this is not a sign-in challenge"));
    };
    let failed = |state: SharedState, name: Option<String>, why: &'static str| async move {
        if let Some(name) = &name {
            state.login_failures.add(&name.to_lowercase());
        }
        audit::record(
            &state.store.pool,
            None,
            "login_failed",
            None,
            json!({ "name": name, "via": "passkey", "why": why }),
        )
        .await;
        ApiError::new(
            StatusCode::UNAUTHORIZED,
            "this passkey is not registered here, or was removed",
        )
    };
    let Ok((handle, cred_id)) = webauthn.identify_discoverable_authentication(&req.credential)
    else {
        return Err(failed(state.clone(), None, "no user handle").await);
    };
    let user: Option<UserRow> = sqlx::query_as(
        "SELECT id, name, display_name, is_admin, disabled FROM user WHERE webauthn_id = ?",
    )
    .bind(handle.to_string())
    .fetch_optional(&state.store.pool)
    .await?;
    let Some(user) = user else {
        return Err(failed(state.clone(), None, "unknown user").await);
    };
    if state.login_failures.recent(&user.name.to_lowercase()) >= MAX_FAILURES {
        return Err(auth::too_many_failures());
    }
    let row: Option<PasskeyRow> = sqlx::query_as(
        "SELECT id, user_id, name, data FROM passkey WHERE credential_id = ? AND user_id = ?",
    )
    .bind(cred_id_text(cred_id))
    .bind(user.id)
    .fetch_optional(&state.store.pool)
    .await?;
    let Some(row) = row else {
        return Err(failed(state.clone(), Some(user.name), "unknown passkey").await);
    };
    let mut passkey: Passkey = serde_json::from_str(&row.data).map_err(internal)?;
    let result =
        match webauthn.finish_discoverable_authentication_v2(&req.credential, ceremony, &passkey) {
            Ok(r) => r,
            Err(e) => {
                tracing::info!("passkey sign-in for {} failed: {e}", user.name);
                return Err(failed(state.clone(), Some(user.name), "bad signature").await);
            }
        };
    if user.disabled {
        return Err(failed(state.clone(), Some(user.name), "disabled").await);
    }
    passkey.update_credential(&result);
    sqlx::query(
        "UPDATE passkey SET data = ?, sign_count = ?, \
         last_used_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?",
    )
    .bind(serde_json::to_string(&passkey).map_err(internal)?)
    .bind(i64::from(result.counter()))
    .bind(row.id)
    .execute(&state.store.pool)
    .await?;
    debug_assert_eq!(row.user_id, user.id);
    state.login_failures.clear(&user.name.to_lowercase());
    auth::signed_in(
        &state,
        user.id,
        user.name,
        user.display_name,
        user.is_admin,
        "login",
        json!({ "via": "passkey", "passkey": row.name }),
    )
    .await
}

// ── Registering ─────────────────────────────────────────────────────────

/// Starts registering a passkey for a user: gives them a WebAuthn user
/// handle if they have none, and excludes the passkeys they already have.
async fn start_registration(state: &SharedState, user_id: i64) -> ApiResult<Challenge> {
    let webauthn = state.passkeys.webauthn()?;
    let (name, display_name, handle): (String, String, Option<String>) =
        sqlx::query_as("SELECT name, display_name, webauthn_id FROM user WHERE id = ?")
            .bind(user_id)
            .fetch_one(&state.store.pool)
            .await?;
    let handle = match handle.and_then(|h| Uuid::parse_str(&h).ok()) {
        Some(h) => h,
        None => {
            let h = Uuid::new_v4();
            sqlx::query("UPDATE user SET webauthn_id = ? WHERE id = ?")
                .bind(h.to_string())
                .bind(user_id)
                .execute(&state.store.pool)
                .await?;
            h
        }
    };
    let existing: Vec<String> = sqlx::query_scalar("SELECT data FROM passkey WHERE user_id = ?")
        .bind(user_id)
        .fetch_all(&state.store.pool)
        .await?;
    let exclude: Vec<CredentialID> = existing
        .iter()
        .filter_map(|d| serde_json::from_str::<Passkey>(d).ok())
        .map(|p| p.cred_id().clone())
        .collect();
    let display_name = if display_name.trim().is_empty() {
        name.clone()
    } else {
        display_name
    };
    let (ccr, registration) = webauthn
        .start_passkey_registration(handle, &name, &display_name, Some(exclude))
        .map_err(webauthn_failed)?;
    let mut options = serde_json::to_value(ccr).map_err(internal)?;
    // Signing in without a user name needs the passkey to be discoverable
    // (a "resident key"), which webauthn-rs leaves optional.
    if let Some(sel) = options
        .pointer_mut("/publicKey/authenticatorSelection")
        .and_then(Value::as_object_mut)
    {
        sel.insert("residentKey".into(), json!("required"));
        sel.insert("requireResidentKey".into(), json!(true));
    }
    let challenge_id = state.passkeys.put(Ceremony::Register {
        user_id,
        state: registration,
    })?;
    Ok(Challenge {
        challenge_id,
        options,
    })
}

/// Checks the browser's answer and stores the new passkey.
async fn finish_registration(
    state: &SharedState,
    user_id: i64,
    challenge_id: &str,
    credential: &RegisterPublicKeyCredential,
    name: &str,
) -> ApiResult<PasskeyInfo> {
    let webauthn = state.passkeys.webauthn()?;
    let name = check_name(name)?;
    let Ceremony::Register {
        user_id: owner,
        state: registration,
    } = state.passkeys.take(challenge_id)?
    else {
        return Err(bad_request("this is not a registration challenge"));
    };
    if owner != user_id {
        return Err(bad_request("this challenge is for someone else"));
    }
    let passkey = webauthn
        .finish_passkey_registration(credential, &registration)
        .map_err(|e| {
            tracing::info!("passkey registration failed: {e}");
            bad_request("the passkey could not be checked; try again")
        })?;
    let id: Option<i64> = sqlx::query_scalar(
        "INSERT INTO passkey (user_id, credential_id, name, data) VALUES (?, ?, ?, ?) \
         ON CONFLICT (credential_id) DO NOTHING RETURNING id",
    )
    .bind(user_id)
    .bind(cred_id_text(passkey.cred_id().as_ref()))
    .bind(&name)
    .bind(serde_json::to_string(&passkey).map_err(internal)?)
    .fetch_optional(&state.store.pool)
    .await?;
    let id = id
        .ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "this passkey is already registered"))?;
    Ok(load(state, user_id)
        .await?
        .into_iter()
        .find(|p| p.id == id)
        .expect("just added"))
}

#[derive(Serialize, sqlx::FromRow)]
struct PasskeyInfo {
    id: i64,
    name: String,
    created_at: String,
    last_used_at: Option<String>,
}

async fn load(state: &SharedState, user_id: i64) -> ApiResult<Vec<PasskeyInfo>> {
    Ok(sqlx::query_as(
        "SELECT id, name, created_at, last_used_at FROM passkey WHERE user_id = ? ORDER BY id",
    )
    .bind(user_id)
    .fetch_all(&state.store.pool)
    .await?)
}

#[derive(Serialize)]
struct MyPasskeys {
    /// Whether this server can use passkeys at all.
    enabled: bool,
    has_password: bool,
    /// The session may add or remove passkeys now, without confirming.
    fresh: bool,
    passkeys: Vec<PasskeyInfo>,
}

fn signed_in(user: &CurrentUser) -> ApiResult<()> {
    if user.session.is_none() {
        return Err(bad_request("sign in to manage passkeys"));
    }
    Ok(())
}

async fn list(State(state): State<SharedState>, user: CurrentUser) -> ApiResult<Json<MyPasskeys>> {
    let has_password: bool =
        sqlx::query_scalar("SELECT password_hash IS NOT NULL FROM user WHERE id = ?")
            .bind(user.id)
            .fetch_one(&state.store.pool)
            .await?;
    Ok(Json(MyPasskeys {
        enabled: state.passkeys.webauthn.is_some(),
        has_password,
        fresh: user.fresh,
        passkeys: load(&state, user.id).await?,
    }))
}

async fn register_options(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Challenge>> {
    signed_in(&user)?;
    auth::require_fresh(&user)?;
    Ok(Json(start_registration(&state, user.id).await?))
}

#[derive(Deserialize)]
struct Register {
    challenge_id: String,
    credential: RegisterPublicKeyCredential,
    name: String,
}

async fn register(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<Register>,
) -> ApiResult<(StatusCode, Json<PasskeyInfo>)> {
    signed_in(&user)?;
    auth::require_fresh(&user)?;
    let info = finish_registration(
        &state,
        user.id,
        &req.challenge_id,
        &req.credential,
        &req.name,
    )
    .await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "passkey_added",
        None,
        json!({ "passkey": info.name }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(info)))
}

#[derive(Deserialize)]
struct Rename {
    name: String,
}

async fn rename(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(req): Json<Rename>,
) -> ApiResult<Json<PasskeyInfo>> {
    signed_in(&user)?;
    let name = check_name(&req.name)?;
    let done = sqlx::query("UPDATE passkey SET name = ? WHERE id = ? AND user_id = ?")
        .bind(&name)
        .bind(id)
        .bind(user.id)
        .execute(&state.store.pool)
        .await?;
    if done.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "no such passkey"));
    }
    Ok(Json(
        load(&state, user.id)
            .await?
            .into_iter()
            .find(|p| p.id == id)
            .expect("just renamed"),
    ))
}

/// Removes one of the user's passkeys, unless it is their last way to
/// sign in.
async fn remove(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    signed_in(&user)?;
    auth::require_fresh(&user)?;
    let mut tx = state.store.pool.begin().await?;
    let name: Option<String> =
        sqlx::query_scalar("SELECT name FROM passkey WHERE id = ? AND user_id = ?")
            .bind(id)
            .bind(user.id)
            .fetch_optional(&mut *tx)
            .await?;
    let name = name.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "no such passkey"))?;
    let (has_password, others): (bool, i64) = sqlx::query_as(
        "SELECT password_hash IS NOT NULL, \
         (SELECT count(*) FROM passkey WHERE user_id = user.id AND id != ?) \
         + (SELECT count(*) FROM oidc_identity WHERE user_id = user.id) \
         FROM user WHERE id = ?",
    )
    .bind(id)
    .bind(user.id)
    .fetch_one(&mut *tx)
    .await?;
    if !has_password && others == 0 {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "this is your only way to sign in; set a password or add another passkey first",
        ));
    }
    sqlx::query("DELETE FROM passkey WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "passkey_removed",
        None,
        json!({ "passkey": name }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

// ── Invitations ─────────────────────────────────────────────────────────

#[derive(Deserialize)]
struct SetupOptions {
    token: String,
}

/// Starts finishing an invitation or reset link with a passkey instead of
/// a password.
async fn setup_options(
    State(state): State<SharedState>,
    Json(req): Json<SetupOptions>,
) -> ApiResult<Json<Challenge>> {
    state.passkeys.webauthn()?;
    let user = auth::setup_user(&state.store.pool, &req.token).await?;
    Ok(Json(start_registration(&state, user.id).await?))
}

#[derive(Deserialize)]
struct Setup {
    token: String,
    challenge_id: String,
    credential: RegisterPublicKeyCredential,
    name: String,
}

/// Registers the passkey, uses up the link, ends the user's other
/// sessions and signs in.
async fn setup(State(state): State<SharedState>, Json(req): Json<Setup>) -> ApiResult<Response> {
    let user = auth::setup_user(&state.store.pool, &req.token).await?;
    let info = finish_registration(
        &state,
        user.id,
        &req.challenge_id,
        &req.credential,
        &req.name,
    )
    .await?;
    let mut tx = state.store.pool.begin().await?;
    sqlx::query("UPDATE user SET setup_token_hash = NULL, setup_expires_at = NULL WHERE id = ?")
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM session WHERE user_id = ?")
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    auth::signed_in(
        &state,
        user.id,
        user.name,
        user.display_name,
        user.is_admin,
        "passkey_added",
        json!({ "passkey": info.name, "via": "setup link" }),
    )
    .await
}

/// Removes all of a user's passkeys (for administrators, when a device is
/// lost). Returns how many there were.
pub async fn clear(pool: &sqlx::SqlitePool, user_id: i64) -> sqlx::Result<u64> {
    Ok(sqlx::query("DELETE FROM passkey WHERE user_id = ?")
        .bind(user_id)
        .execute(pool)
        .await?
        .rows_affected())
}

fn webauthn_failed(e: WebauthnError) -> ApiError {
    tracing::error!("webauthn: {e}");
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "passkeys failed")
}

fn internal(e: impl std::fmt::Display) -> ApiError {
    tracing::error!("passkeys: {e}");
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "passkeys failed")
}
