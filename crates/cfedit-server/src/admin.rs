//! Administration: users, groups, roles and grants, and the effective
//! permission checker ("why can Bob edit this?").
//!
//! Users, groups and roles are for administrators. Grants can also be
//! changed by delegated administrators: users with the `grant` permission,
//! on patterns inside the ones they hold it on.

use crate::access::{
    self, FileKind, Permission, format_kinds, format_permissions, parse_kinds, parse_permissions,
    valid_pattern,
};
use crate::api::{ApiError, ApiResult, SharedState};
use crate::audit;
use crate::auth::{self, CurrentUser};
use crate::store::BeginWrite;
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post, put},
};
use serde::{Deserialize, Serialize};
use serde_json::json;

pub fn router() -> Router<SharedState> {
    Router::new()
        .route("/users", get(list_users).post(create_user))
        .route("/users/{id}", put(update_user).delete(delete_user))
        .route("/users/{id}/setup-link", post(setup_link))
        .route("/users/{id}/sign-out", post(sign_out))
        .route(
            "/users/{id}/passkeys",
            axum::routing::delete(clear_passkeys),
        )
        .route(
            "/users/{id}/identities",
            axum::routing::delete(clear_identities),
        )
        .route("/groups", get(list_groups).post(create_group))
        .route("/groups/{id}", put(update_group).delete(delete_group))
        .route("/roles", get(list_roles).post(create_role))
        .route("/roles/{id}", put(update_role).delete(delete_role))
        .route("/grants", get(list_grants).post(create_grant))
        .route("/grants/{id}", axum::routing::delete(delete_grant))
        .route(
            "/review-optional",
            get(list_review_optional).post(add_review_optional),
        )
        .route(
            "/review-optional/{id}",
            axum::routing::delete(delete_review_optional),
        )
        .route("/principals", get(principals))
        .route("/permissions/effective", get(effective))
}

#[derive(Serialize, sqlx::FromRow)]
struct OptionalReview {
    id: i64,
    pattern: String,
    created_at: String,
}

/// The path patterns where review is optional (administrators only).
async fn list_review_optional(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Vec<OptionalReview>>> {
    require_admin(&user)?;
    Ok(Json(
        sqlx::query_as("SELECT id, pattern, created_at FROM review_optional ORDER BY pattern")
            .fetch_all(&state.store.pool)
            .await?,
    ))
}

#[derive(Deserialize)]
struct NewOptionalReview {
    pattern: String,
}

/// Makes review optional on a path pattern: users with `commit` there
/// may commit their copies directly (never maps).
async fn add_review_optional(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<NewOptionalReview>,
) -> ApiResult<(StatusCode, Json<OptionalReview>)> {
    require_admin(&user)?;
    let pattern = req.pattern.trim().to_string();
    if !crate::access::valid_pattern(&pattern) {
        return Err(ApiError::bad_request(format!("invalid pattern: {pattern}")));
    }
    let row: Option<OptionalReview> = sqlx::query_as(
        "INSERT INTO review_optional (pattern) VALUES (?) ON CONFLICT (pattern) DO NOTHING
         RETURNING id, pattern, created_at",
    )
    .bind(&pattern)
    .fetch_optional(&state.store.pool)
    .await?;
    let row = row.ok_or_else(|| ApiError::conflict("review is optional there already"))?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "review_optional_added",
        Some(&pattern),
        serde_json::json!({ "id": row.id }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(row)))
}

async fn delete_review_optional(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    require_admin(&user)?;
    let pattern: Option<String> =
        sqlx::query_scalar("DELETE FROM review_optional WHERE id = ? RETURNING pattern")
            .bind(id)
            .fetch_optional(&state.store.pool)
            .await?;
    let pattern = pattern.ok_or_else(|| ApiError::not_found("no such pattern"))?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "review_optional_removed",
        Some(&pattern),
        serde_json::json!({ "id": id }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) fn require_admin(user: &CurrentUser) -> ApiResult<()> {
    if user.is_admin {
        Ok(())
    } else {
        Err(ApiError::forbidden("only administrators can do this"))
    }
}

/// User and group names: letters, digits, `.`, `_` and `-`.
fn valid_name(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn check_text(what: &str, s: &str, max: usize) -> ApiResult<()> {
    if s.len() > max || s.chars().any(char::is_control) {
        return Err(ApiError::bad_request(format!(
            "the {what} is too long or has control characters"
        )));
    }
    Ok(())
}

/// A unique-constraint failure as a 409, other errors as they are.
fn conflict_on_unique(e: sqlx::Error, msg: &str) -> ApiError {
    match &e {
        sqlx::Error::Database(d) if d.is_unique_violation() => ApiError::conflict(msg),
        _ => e.into(),
    }
}

// ── Users ───────────────────────────────────────────────────────────────

#[derive(Serialize, sqlx::FromRow)]
struct UserRow {
    id: i64,
    name: String,
    display_name: String,
    git_name: Option<String>,
    git_email: Option<String>,
    /// The e-mail was set by an administrator (or a provider), not by the
    /// user: only such an address links a first sign-in with a provider.
    git_email_trusted: bool,
    is_admin: bool,
    disabled: bool,
    has_password: bool,
    passkeys: i64,
    /// How many accounts at OpenID Connect providers are linked.
    identities: i64,
    /// How many API tokens the user has.
    tokens: i64,
    /// When an unused invitation or reset link stops working.
    setup_expires_at: Option<String>,
    created_at: String,
    #[sqlx(skip)]
    groups: Vec<i64>,
}

async fn load_users(state: &SharedState, id: Option<i64>) -> ApiResult<Vec<UserRow>> {
    let mut users: Vec<UserRow> = sqlx::query_as(
        "SELECT id, name, display_name, git_name, git_email, git_email_trusted, is_admin, disabled, \
         password_hash IS NOT NULL AS has_password, \
         (SELECT count(*) FROM passkey p WHERE p.user_id = user.id) AS passkeys, \
         (SELECT count(*) FROM oidc_identity i WHERE i.user_id = user.id) AS identities, \
         (SELECT count(*) FROM api_token t WHERE t.user_id = user.id) AS tokens, \
         CASE WHEN setup_expires_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now') \
              THEN setup_expires_at END AS setup_expires_at, created_at \
         FROM user WHERE ?1 IS NULL OR id = ?1 ORDER BY name COLLATE NOCASE",
    )
    .bind(id)
    .fetch_all(&state.store.pool)
    .await?;
    let members: Vec<(i64, i64)> = sqlx::query_as("SELECT user_id, group_id FROM group_member")
        .fetch_all(&state.store.pool)
        .await?;
    for u in &mut users {
        u.groups = members
            .iter()
            .filter(|(user, _)| *user == u.id)
            .map(|(_, g)| *g)
            .collect();
    }
    Ok(users)
}

async fn load_user(state: &SharedState, id: i64) -> ApiResult<UserRow> {
    load_users(state, Some(id))
        .await?
        .pop()
        .ok_or_else(|| ApiError::not_found("no such user"))
}

async fn list_users(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Vec<UserRow>>> {
    require_admin(&user)?;
    Ok(Json(load_users(&state, None).await?))
}

#[derive(Deserialize)]
struct NewUser {
    name: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    is_admin: bool,
    #[serde(default)]
    groups: Vec<i64>,
}

#[derive(Serialize)]
struct WithSetupToken {
    user: UserRow,
    /// One-time token for `#setup=<token>`; shown once.
    setup_token: String,
}

async fn set_groups(
    tx: &mut sqlx::SqliteConnection,
    user_id: i64,
    groups: &[i64],
) -> ApiResult<()> {
    sqlx::query("DELETE FROM group_member WHERE user_id = ?")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    for g in groups {
        // `everyone` (1) holds every user without listing them.
        if *g == 1 {
            continue;
        }
        let done = sqlx::query(
            "INSERT OR IGNORE INTO group_member (group_id, user_id) \
             SELECT id, ? FROM user_group WHERE id = ?",
        )
        .bind(user_id)
        .bind(g)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            let exists: Option<i64> = sqlx::query_scalar("SELECT id FROM user_group WHERE id = ?")
                .bind(g)
                .fetch_optional(&mut *tx)
                .await?;
            if exists.is_none() {
                return Err(ApiError::bad_request("no such group"));
            }
        }
    }
    Ok(())
}

/// Creates a user and returns an invitation token for them.
async fn create_user(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<NewUser>,
) -> ApiResult<(StatusCode, Json<WithSetupToken>)> {
    require_admin(&user)?;
    let name = req.name.trim();
    if !valid_name(name) {
        return Err(ApiError::bad_request(
            "the user name must be 1 to 64 letters, digits, '.', '_' or '-'",
        ));
    }
    let display = match req.display_name.trim() {
        "" => name,
        d => d,
    };
    check_text("display name", display, 200)?;
    let mut tx = state.store.pool.begin_write().await?;
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO user (name, display_name, is_admin) VALUES (?, ?, ?) RETURNING id",
    )
    .bind(name)
    .bind(display)
    .bind(req.is_admin)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| conflict_on_unique(e, "a user with that name exists"))?;
    set_groups(&mut tx, id, &req.groups).await?;
    tx.commit().await?;
    let token = auth::issue_setup_token(&state.store.pool, id).await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "user_created",
        None,
        json!({ "user": name, "is_admin": req.is_admin, "groups": req.groups }),
    )
    .await;
    Ok((
        StatusCode::CREATED,
        Json(WithSetupToken {
            user: load_user(&state, id).await?,
            setup_token: token,
        }),
    ))
}

#[derive(Deserialize)]
struct UpdateUser {
    name: String,
    display_name: String,
    #[serde(default)]
    git_name: Option<String>,
    #[serde(default)]
    git_email: Option<String>,
    is_admin: bool,
    disabled: bool,
    groups: Vec<i64>,
}

/// Enabled administrators other than `id`.
async fn other_admins(state: &SharedState, id: i64) -> ApiResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT count(*) FROM user WHERE is_admin = 1 AND disabled = 0 AND id != ?",
    )
    .bind(id)
    .fetch_one(&state.store.pool)
    .await?)
}

async fn update_user(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(req): Json<UpdateUser>,
) -> ApiResult<Json<UserRow>> {
    require_admin(&user)?;
    let before = load_user(&state, id).await?;
    let name = req.name.trim();
    if !valid_name(name) {
        return Err(ApiError::bad_request(
            "the user name must be 1 to 64 letters, digits, '.', '_' or '-'",
        ));
    }
    let display = req.display_name.trim();
    if display.is_empty() {
        return Err(ApiError::bad_request("the display name is empty"));
    }
    check_text("display name", display, 200)?;
    let blank = |s: &Option<String>| {
        s.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    let (git_name, git_email) = (blank(&req.git_name), blank(&req.git_email));
    check_text("git name", git_name.as_deref().unwrap_or(""), 200)?;
    check_text("git e-mail", git_email.as_deref().unwrap_or(""), 200)?;
    let loses_admin = before.is_admin && !before.disabled && (!req.is_admin || req.disabled);
    if loses_admin && other_admins(&state, id).await? == 0 {
        return Err(ApiError::conflict(
            "this is the last administrator; make someone else one first",
        ));
    }
    if id == user.id && (req.disabled || !req.is_admin) {
        return Err(ApiError::conflict(
            "you cannot disable yourself or drop your own administrator rights",
        ));
    }
    let mut tx = state.store.pool.begin_write().await?;
    sqlx::query(
        "UPDATE user SET name = ?, display_name = ?, git_name = ?, git_email = ?, \
         git_email_trusted = 1, is_admin = ?, disabled = ? WHERE id = ?",
    )
    .bind(name)
    .bind(display)
    .bind(&git_name)
    .bind(&git_email)
    .bind(req.is_admin)
    .bind(req.disabled)
    .bind(id)
    .execute(&mut *tx)
    .await
    .map_err(|e| conflict_on_unique(e, "a user with that name exists"))?;
    set_groups(&mut tx, id, &req.groups).await?;
    if req.disabled {
        sqlx::query("DELETE FROM session WHERE user_id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    let after = load_user(&state, id).await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "user_changed",
        None,
        json!({
            "user": after.name,
            "renamed_from": (before.name != after.name).then_some(&before.name),
            "is_admin": after.is_admin,
            "disabled": after.disabled,
            "groups": after.groups,
        }),
    )
    .await;
    Ok(Json(after))
}

/// Deletes a user who owns nothing; others should be disabled instead, so
/// their copies and shared editor objects stay.
async fn delete_user(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    require_admin(&user)?;
    let target = load_user(&state, id).await?;
    if id == user.id {
        return Err(ApiError::conflict("you cannot delete yourself"));
    }
    if target.is_admin && !target.disabled && other_admins(&state, id).await? == 0 {
        return Err(ApiError::conflict("this is the last administrator"));
    }
    let owned: i64 = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM copy WHERE owner_id = ?1) \
              + (SELECT count(*) FROM editor_object WHERE owner_id = ?1)",
    )
    .bind(id)
    .fetch_one(&state.store.pool)
    .await?;
    if owned > 0 {
        return Err(ApiError::conflict(
            "this user owns copies or editor objects; disable the account instead",
        ));
    }
    sqlx::query("DELETE FROM user WHERE id = ?")
        .bind(id)
        .execute(&state.store.pool)
        .await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "user_deleted",
        None,
        json!({ "user": target.name }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

/// A new invitation or password-reset link. The old password keeps working
/// until the link is used.
async fn setup_link(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Json<WithSetupToken>> {
    require_admin(&user)?;
    let target = load_user(&state, id).await?;
    let token = auth::issue_setup_token(&state.store.pool, id).await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "setup_link",
        None,
        json!({ "user": target.name }),
    )
    .await;
    Ok(Json(WithSetupToken {
        user: load_user(&state, id).await?,
        setup_token: token,
    }))
}

/// Removes all of a user's passkeys, for a lost device. Their sessions go
/// on; sign them out too if the device may be in the wrong hands.
async fn clear_passkeys(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Json<UserRow>> {
    require_admin(&user)?;
    let target = load_user(&state, id).await?;
    let n = crate::passkey::clear(&state.store.pool, id).await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "passkeys_cleared",
        None,
        json!({ "user": target.name, "count": n }),
    )
    .await;
    Ok(Json(load_user(&state, id).await?))
}

/// Unlinks all of a user's accounts at OpenID Connect providers, e.g.
/// when one was linked by mistake.
async fn clear_identities(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<Json<UserRow>> {
    require_admin(&user)?;
    let target = load_user(&state, id).await?;
    let n = crate::oidc::clear(&state.store.pool, id).await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "identities_cleared",
        None,
        json!({ "user": target.name, "count": n }),
    )
    .await;
    Ok(Json(load_user(&state, id).await?))
}

/// Ends all of a user's sessions.
async fn sign_out(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    require_admin(&user)?;
    let target = load_user(&state, id).await?;
    sqlx::query("DELETE FROM session WHERE user_id = ?")
        .bind(id)
        .execute(&state.store.pool)
        .await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "sessions_revoked",
        None,
        json!({ "user": target.name }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

// ── Groups ──────────────────────────────────────────────────────────────

#[derive(Serialize, sqlx::FromRow)]
struct GroupRow {
    id: i64,
    name: String,
    description: String,
    builtin: bool,
    /// Member user ids; empty for `everyone`, which holds every user.
    #[sqlx(skip)]
    members: Vec<i64>,
}

async fn load_groups(state: &SharedState) -> ApiResult<Vec<GroupRow>> {
    let mut groups: Vec<GroupRow> = sqlx::query_as(
        "SELECT id, name, description, builtin FROM user_group ORDER BY builtin DESC, name COLLATE NOCASE",
    )
    .fetch_all(&state.store.pool)
    .await?;
    let members: Vec<(i64, i64)> = sqlx::query_as("SELECT group_id, user_id FROM group_member")
        .fetch_all(&state.store.pool)
        .await?;
    for g in &mut groups {
        g.members = members
            .iter()
            .filter(|(group, _)| *group == g.id)
            .map(|(_, u)| *u)
            .collect();
    }
    Ok(groups)
}

async fn load_group(state: &SharedState, id: i64) -> ApiResult<GroupRow> {
    load_groups(state)
        .await?
        .into_iter()
        .find(|g| g.id == id)
        .ok_or_else(|| ApiError::not_found("no such group"))
}

async fn list_groups(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Vec<GroupRow>>> {
    require_admin(&user)?;
    Ok(Json(load_groups(&state).await?))
}

#[derive(Deserialize)]
struct GroupBody {
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    members: Vec<i64>,
}

async fn set_members(
    tx: &mut sqlx::SqliteConnection,
    group_id: i64,
    members: &[i64],
) -> ApiResult<()> {
    sqlx::query("DELETE FROM group_member WHERE group_id = ?")
        .bind(group_id)
        .execute(&mut *tx)
        .await?;
    for u in members {
        let done = sqlx::query(
            "INSERT OR IGNORE INTO group_member (group_id, user_id) SELECT ?, id FROM user WHERE id = ?",
        )
        .bind(group_id)
        .bind(u)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            let exists: Option<i64> = sqlx::query_scalar("SELECT id FROM user WHERE id = ?")
                .bind(u)
                .fetch_optional(&mut *tx)
                .await?;
            if exists.is_none() {
                return Err(ApiError::bad_request("no such user"));
            }
        }
    }
    Ok(())
}

fn check_group(req: &GroupBody) -> ApiResult<()> {
    if !valid_name(req.name.trim()) {
        return Err(ApiError::bad_request(
            "the group name must be 1 to 64 letters, digits, '.', '_' or '-'",
        ));
    }
    check_text("description", &req.description, 500)
}

async fn create_group(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<GroupBody>,
) -> ApiResult<(StatusCode, Json<GroupRow>)> {
    require_admin(&user)?;
    check_group(&req)?;
    let mut tx = state.store.pool.begin_write().await?;
    let id: i64 =
        sqlx::query_scalar("INSERT INTO user_group (name, description) VALUES (?, ?) RETURNING id")
            .bind(req.name.trim())
            .bind(req.description.trim())
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| conflict_on_unique(e, "a group with that name exists"))?;
    set_members(&mut tx, id, &req.members).await?;
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "group_created",
        None,
        json!({ "group": req.name.trim(), "members": req.members }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(load_group(&state, id).await?)))
}

async fn update_group(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(req): Json<GroupBody>,
) -> ApiResult<Json<GroupRow>> {
    require_admin(&user)?;
    check_group(&req)?;
    let before = load_group(&state, id).await?;
    if before.builtin && (req.name.trim() != before.name || !req.members.is_empty()) {
        return Err(ApiError::conflict(
            "`everyone` cannot be renamed and always holds every user",
        ));
    }
    let mut tx = state.store.pool.begin_write().await?;
    sqlx::query("UPDATE user_group SET name = ?, description = ? WHERE id = ?")
        .bind(req.name.trim())
        .bind(req.description.trim())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|e| conflict_on_unique(e, "a group with that name exists"))?;
    if !before.builtin {
        set_members(&mut tx, id, &req.members).await?;
    }
    tx.commit().await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "group_changed",
        None,
        json!({ "group": req.name.trim(), "renamed_from": (before.name != req.name.trim()).then_some(&before.name), "members": req.members }),
    )
    .await;
    Ok(Json(load_group(&state, id).await?))
}

async fn delete_group(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    require_admin(&user)?;
    let group = load_group(&state, id).await?;
    if group.builtin {
        return Err(ApiError::conflict("`everyone` cannot be deleted"));
    }
    // Its grants and role assignments go with it (ON DELETE CASCADE).
    sqlx::query("DELETE FROM user_group WHERE id = ?")
        .bind(id)
        .execute(&state.store.pool)
        .await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "group_deleted",
        None,
        json!({ "group": group.name }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

// ── Roles ───────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone)]
struct RuleBody {
    pattern: String,
    /// The kinds of file the rule covers; empty means every kind.
    #[serde(default)]
    kinds: Vec<FileKind>,
    permissions: Vec<Permission>,
    #[serde(default = "allow")]
    effect: String,
}

fn allow() -> String {
    "allow".to_string()
}

#[derive(Serialize)]
struct RoleRow {
    id: i64,
    name: String,
    description: String,
    rules: Vec<RuleBody>,
    /// Users and groups the role is assigned to.
    users: Vec<i64>,
    groups: Vec<i64>,
}

async fn load_roles(state: &SharedState) -> ApiResult<Vec<RoleRow>> {
    let roles: Vec<(i64, String, String)> =
        sqlx::query_as("SELECT id, name, description FROM role ORDER BY id")
            .fetch_all(&state.store.pool)
            .await?;
    let rules: Vec<(i64, String, String, String, String)> = sqlx::query_as(
        "SELECT role_id, pattern, permissions, effect, kinds FROM role_rule ORDER BY id",
    )
    .fetch_all(&state.store.pool)
    .await?;
    let assigned: Vec<(i64, Option<i64>, Option<i64>)> =
        sqlx::query_as("SELECT role_id, user_id, group_id FROM role_assignment ORDER BY id")
            .fetch_all(&state.store.pool)
            .await?;
    Ok(roles
        .into_iter()
        .map(|(id, name, description)| RoleRow {
            id,
            name,
            description,
            rules: rules
                .iter()
                .filter(|r| r.0 == id)
                .map(|r| RuleBody {
                    pattern: r.1.clone(),
                    kinds: parse_kinds(&r.4).unwrap_or_default(),
                    permissions: parse_permissions(&r.2).unwrap_or_default(),
                    effect: r.3.clone(),
                })
                .collect(),
            users: assigned
                .iter()
                .filter(|a| a.0 == id)
                .filter_map(|a| a.1)
                .collect(),
            groups: assigned
                .iter()
                .filter(|a| a.0 == id)
                .filter_map(|a| a.2)
                .collect(),
        })
        .collect())
}

async fn load_role(state: &SharedState, id: i64) -> ApiResult<RoleRow> {
    load_roles(state)
        .await?
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| ApiError::not_found("no such role"))
}

async fn list_roles(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Vec<RoleRow>>> {
    require_admin(&user)?;
    Ok(Json(load_roles(&state).await?))
}

#[derive(Deserialize)]
struct RoleBody {
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    rules: Vec<RuleBody>,
    #[serde(default)]
    users: Vec<i64>,
    #[serde(default)]
    groups: Vec<i64>,
}

/// Kinds in canonical order, without duplicates.
fn sorted_kinds(kinds: &[FileKind]) -> Vec<FileKind> {
    let mut k = kinds.to_vec();
    k.sort();
    k.dedup();
    k
}

fn check_rule(r: &RuleBody) -> ApiResult<()> {
    if !valid_pattern(&r.pattern) {
        return Err(ApiError::bad_request(format!(
            "invalid pattern: {}",
            r.pattern
        )));
    }
    if r.permissions.is_empty() {
        return Err(ApiError::bad_request(
            "a rule needs at least one permission",
        ));
    }
    if r.effect != "allow" && r.effect != "deny" {
        return Err(ApiError::bad_request("the effect must be allow or deny"));
    }
    Ok(())
}

fn check_role(req: &RoleBody) -> ApiResult<()> {
    let name = req.name.trim();
    if name.is_empty() {
        return Err(ApiError::bad_request("the role needs a name"));
    }
    check_text("name", name, 100)?;
    check_text("description", &req.description, 500)?;
    if req.rules.len() > 500 {
        return Err(ApiError::bad_request("too many rules"));
    }
    req.rules.iter().try_for_each(check_rule)
}

async fn write_role(tx: &mut sqlx::SqliteConnection, id: i64, req: &RoleBody) -> ApiResult<()> {
    sqlx::query("DELETE FROM role_rule WHERE role_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    for r in &req.rules {
        sqlx::query(
            "INSERT INTO role_rule (role_id, pattern, permissions, effect, kinds) \
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(&r.pattern)
        .bind(format_permissions(&r.permissions))
        .bind(&r.effect)
        .bind(format_kinds(&sorted_kinds(&r.kinds)))
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query("DELETE FROM role_assignment WHERE role_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let pairs = req
        .users
        .iter()
        .map(|u| (Some(*u), None))
        .chain(req.groups.iter().map(|g| (None, Some(*g))));
    for (u, g) in pairs {
        let done = sqlx::query(
            "INSERT OR IGNORE INTO role_assignment (role_id, user_id, group_id) \
             SELECT ?1, ?2, ?3 WHERE (?2 IS NULL OR EXISTS (SELECT 1 FROM user WHERE id = ?2)) \
             AND (?3 IS NULL OR EXISTS (SELECT 1 FROM user_group WHERE id = ?3))",
        )
        .bind(id)
        .bind(u)
        .bind(g)
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            let dup: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM role_assignment WHERE role_id = ?1 \
                 AND ifnull(user_id, 0) = ifnull(?2, 0) AND ifnull(group_id, 0) = ifnull(?3, 0)",
            )
            .bind(id)
            .bind(u)
            .bind(g)
            .fetch_one(&mut *tx)
            .await?;
            if dup == 0 {
                return Err(ApiError::bad_request("no such user or group"));
            }
        }
    }
    Ok(())
}

async fn create_role(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<RoleBody>,
) -> ApiResult<(StatusCode, Json<RoleRow>)> {
    require_admin(&user)?;
    check_role(&req)?;
    let mut tx = state.store.pool.begin_write().await?;
    let id: i64 =
        sqlx::query_scalar("INSERT INTO role (name, description) VALUES (?, ?) RETURNING id")
            .bind(req.name.trim())
            .bind(req.description.trim())
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| conflict_on_unique(e, "a role with that name exists"))?;
    write_role(&mut tx, id, &req).await?;
    tx.commit().await?;
    let role = load_role(&state, id).await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "role_created",
        None,
        json!({ "role": role.name, "rules": role.rules, "users": role.users, "groups": role.groups }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(role)))
}

async fn update_role(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
    Json(req): Json<RoleBody>,
) -> ApiResult<Json<RoleRow>> {
    require_admin(&user)?;
    check_role(&req)?;
    let before = load_role(&state, id).await?;
    let mut tx = state.store.pool.begin_write().await?;
    sqlx::query("UPDATE role SET name = ?, description = ? WHERE id = ?")
        .bind(req.name.trim())
        .bind(req.description.trim())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|e| conflict_on_unique(e, "a role with that name exists"))?;
    write_role(&mut tx, id, &req).await?;
    tx.commit().await?;
    let role = load_role(&state, id).await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "role_changed",
        None,
        json!({
            "role": role.name,
            "renamed_from": (before.name != role.name).then_some(&before.name),
            "rules": role.rules, "users": role.users, "groups": role.groups,
        }),
    )
    .await;
    Ok(Json(role))
}

async fn delete_role(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    require_admin(&user)?;
    let role = load_role(&state, id).await?;
    sqlx::query("DELETE FROM role WHERE id = ?")
        .bind(id)
        .execute(&state.store.pool)
        .await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "role_deleted",
        None,
        json!({ "role": role.name }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

// ── Grants ──────────────────────────────────────────────────────────────

#[derive(Serialize, sqlx::FromRow)]
struct GrantRow {
    id: i64,
    user_id: Option<i64>,
    group_id: Option<i64>,
    /// The user's or group's name.
    principal: String,
    pattern: String,
    #[sqlx(rename = "kinds")]
    #[serde(skip)]
    kind_text: String,
    #[sqlx(skip)]
    kinds: Vec<FileKind>,
    #[sqlx(rename = "permissions")]
    #[serde(skip)]
    permission_text: String,
    #[sqlx(skip)]
    permissions: Vec<Permission>,
    effect: String,
    created_by: Option<String>,
    created_at: String,
}

async fn load_grants(state: &SharedState, id: Option<i64>) -> ApiResult<Vec<GrantRow>> {
    let mut rows: Vec<GrantRow> = sqlx::query_as(
        "SELECT g.id, g.user_id, g.group_id, COALESCE(u.name, gr.name) AS principal, \
         g.pattern, g.kinds, g.permissions, g.effect, c.name AS created_by, g.created_at \
         FROM access_grant g \
         LEFT JOIN user u ON u.id = g.user_id \
         LEFT JOIN user_group gr ON gr.id = g.group_id \
         LEFT JOIN user c ON c.id = g.created_by \
         WHERE ?1 IS NULL OR g.id = ?1 \
         ORDER BY g.pattern, principal, g.id",
    )
    .bind(id)
    .fetch_all(&state.store.pool)
    .await?;
    for r in &mut rows {
        r.permissions = parse_permissions(&r.permission_text).unwrap_or_default();
        r.kinds = parse_kinds(&r.kind_text).unwrap_or_default();
    }
    Ok(rows)
}

/// All grants for administrators; for delegated administrators, the ones
/// on patterns they may change.
async fn list_grants(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Vec<GrantRow>>> {
    let access = user.access(&state).await?;
    if !access.grants_anything() {
        return Err(ApiError::forbidden("you cannot change any grants"));
    }
    let grants = load_grants(&state, None).await?;
    Ok(Json(
        grants
            .into_iter()
            .filter(|g| access.may_grant_kinds(&g.pattern, &g.kinds))
            .collect(),
    ))
}

#[derive(Deserialize)]
struct NewGrant {
    user_id: Option<i64>,
    group_id: Option<i64>,
    pattern: String,
    #[serde(default)]
    kinds: Vec<FileKind>,
    permissions: Vec<Permission>,
    #[serde(default = "allow")]
    effect: String,
}

async fn create_grant(
    State(state): State<SharedState>,
    user: CurrentUser,
    Json(req): Json<NewGrant>,
) -> ApiResult<(StatusCode, Json<GrantRow>)> {
    if req.user_id.is_some() == req.group_id.is_some() {
        return Err(ApiError::bad_request("give either user_id or group_id"));
    }
    let pattern = req.pattern.trim().to_string();
    check_rule(&RuleBody {
        pattern: pattern.clone(),
        kinds: req.kinds.clone(),
        permissions: req.permissions.clone(),
        effect: req.effect.clone(),
    })?;
    let access = user.access(&state).await?;
    let kinds = sorted_kinds(&req.kinds);
    if !access.may_grant_kinds(&pattern, &kinds) {
        return Err(ApiError::forbidden(format!(
            "you cannot change grants on {pattern}{}",
            if kinds.is_empty() {
                String::new()
            } else {
                format!(" for {}", format_kinds(&kinds))
            }
        )));
    }
    let mut perms = req.permissions.clone();
    perms.sort();
    perms.dedup();
    let id: Option<i64> = sqlx::query_scalar(
        "INSERT INTO access_grant (user_id, group_id, pattern, permissions, effect, created_by, kinds) \
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 \
         WHERE (?1 IS NULL OR EXISTS (SELECT 1 FROM user WHERE id = ?1)) \
         AND (?2 IS NULL OR EXISTS (SELECT 1 FROM user_group WHERE id = ?2)) \
         RETURNING id",
    )
    .bind(req.user_id)
    .bind(req.group_id)
    .bind(&pattern)
    .bind(format_permissions(&perms))
    .bind(&req.effect)
    .bind(user.id)
    .bind(format_kinds(&kinds))
    .fetch_optional(&state.store.pool)
    .await?;
    let id = id.ok_or_else(|| ApiError::bad_request("no such user or group"))?;
    let grant = load_grants(&state, Some(id))
        .await?
        .pop()
        .expect("just inserted");
    audit::record(
        &state.store.pool,
        Some(&user),
        "grant_created",
        Some(&pattern),
        json!({ "id": id, "principal": grant.principal, "group": req.group_id.is_some(),
                "kinds": grant.kinds, "permissions": grant.permissions,
                "effect": grant.effect }),
    )
    .await;
    Ok((StatusCode::CREATED, Json(grant)))
}

async fn delete_grant(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    let grant = load_grants(&state, Some(id))
        .await?
        .pop()
        .ok_or_else(|| ApiError::not_found("no such grant"))?;
    let access = user.access(&state).await?;
    if !access.may_grant_kinds(&grant.pattern, &grant.kinds) {
        return Err(ApiError::forbidden(format!(
            "you cannot change grants on {}",
            grant.pattern
        )));
    }
    sqlx::query("DELETE FROM access_grant WHERE id = ?")
        .bind(id)
        .execute(&state.store.pool)
        .await?;
    audit::record(
        &state.store.pool,
        Some(&user),
        "grant_deleted",
        Some(&grant.pattern),
        json!({ "id": id, "principal": grant.principal, "group": grant.group_id.is_some(),
                "kinds": grant.kinds, "permissions": grant.permissions,
                "effect": grant.effect }),
    )
    .await;
    Ok(StatusCode::NO_CONTENT)
}

// ── Lookups ─────────────────────────────────────────────────────────────

#[derive(Serialize, sqlx::FromRow)]
struct Principal {
    id: i64,
    name: String,
    display_name: String,
}

#[derive(Serialize)]
struct Principals {
    users: Vec<Principal>,
    groups: Vec<Principal>,
}

/// Users and groups to pick from when granting. For administrators and
/// delegated administrators.
async fn principals(
    State(state): State<SharedState>,
    user: CurrentUser,
) -> ApiResult<Json<Principals>> {
    if !user.access(&state).await?.grants_anything() {
        return Err(ApiError::forbidden("you cannot change any grants"));
    }
    let users = sqlx::query_as(
        "SELECT id, name, display_name FROM user WHERE disabled = 0 ORDER BY name COLLATE NOCASE",
    )
    .fetch_all(&state.store.pool)
    .await?;
    let groups = sqlx::query_as(
        "SELECT id, name, description AS display_name FROM user_group \
         ORDER BY builtin DESC, name COLLATE NOCASE",
    )
    .fetch_all(&state.store.pool)
    .await?;
    Ok(Json(Principals { users, groups }))
}

#[derive(Deserialize)]
struct EffectiveQuery {
    /// User name; default: the caller.
    user: Option<String>,
    path: String,
}

#[derive(Serialize)]
struct Effective {
    user: String,
    path: String,
    /// The path's kind for rights.
    kind: access::FileKind,
    is_admin: bool,
    disabled: bool,
    decisions: Vec<access::Decision>,
}

/// What a user may do on a path, and which rule decided each permission.
/// Anyone may ask about themselves; administrators about anyone; delegated
/// administrators about paths where they may change grants.
async fn effective(
    State(state): State<SharedState>,
    user: CurrentUser,
    Query(q): Query<EffectiveQuery>,
) -> ApiResult<Json<Effective>> {
    if !crate::paths::valid_path(&q.path) {
        return Err(ApiError::bad_request("invalid path"));
    }
    let name = q.user.as_deref().unwrap_or(&user.name);
    let target: Option<(i64, String, bool, bool)> = sqlx::query_as(
        "SELECT id, name, is_admin, disabled FROM user WHERE name = ? COLLATE NOCASE",
    )
    .bind(name)
    .fetch_optional(&state.store.pool)
    .await?;
    let (id, name, is_admin, disabled) =
        target.ok_or_else(|| ApiError::not_found("no such user"))?;
    if id != user.id
        && !user
            .access(&state)
            .await?
            .may_grant_kinds(&q.path, &[access::rights_kind(&q.path)])
    {
        return Err(ApiError::forbidden(
            "you can only check your own permissions here",
        ));
    }
    let access = access::load(&state.store.pool, id, is_admin).await?;
    let decisions = Permission::ALL
        .into_iter()
        .map(|p| {
            let mut d = access.decide(&q.path, p);
            d.allowed = d.allowed && !disabled;
            d
        })
        .collect();
    Ok(Json(Effective {
        user: name,
        kind: access::rights_kind(&q.path),
        path: q.path,
        is_admin,
        disabled,
        decisions,
    }))
}
