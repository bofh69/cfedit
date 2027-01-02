//! API tokens: made from a signed-in browser, used as `Bearer` tokens,
//! limited to their scope and their user's rights, and revoked.

mod common;
use axum::http::StatusCode;
use common::*;
use serde_json::{Value, json};

const MAP: &str = "arch map\nname Test\nwidth 1\nheight 1\nend\n";
const ADMIN_PW: &str = "admin password";

struct Env {
    _dir: tempfile::TempDir,
    app: axum::Router,
    admin: Session,
    pool: sqlx::SqlitePool,
}

async fn setup() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let maps = dir.path().join("maps");
    let lib = dir.path().join("lib");
    for repo in [&maps, &lib] {
        std::fs::create_dir(repo).unwrap();
        git(repo, &["init", "-q"]);
    }
    commit_file(&maps, "test/small", MAP, "Add map");
    commit_file(&maps, "scorn/town", MAP, "Add town");
    commit_file(&lib, "config/motd", "Hello\n", "Add motd");
    let data = dir.path().join("data");
    let repos = format!(
        "[[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\n\
         [[repository]]\nname = \"crossfire-lib\"\npath = {:?}\nmount = \"lib\"\n",
        maps.display().to_string(),
        lib.display().to_string()
    );
    let app = app_with(&data, &repos).await;
    let store = crossfire_creator_server::store::Store::open(&data)
        .await
        .unwrap();
    assert!(
        crossfire_creator_server::auth::set_password(&store.pool, 1, ADMIN_PW)
            .await
            .is_ok()
    );
    let admin = login(&app, "local", ADMIN_PW).await;
    Env {
        _dir: dir,
        app,
        admin,
        pool: store.pool,
    }
}

/// Makes a user `name` with a password and signs them in.
async fn user(env: &Env, name: &str) -> (i64, Session) {
    let r = env
        .admin
        .post(&env.app, "/api/v1/users", json!({ "name": name }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["user"]["id"].as_i64().unwrap();
    let token = r.json()["setup_token"].as_str().unwrap().to_string();
    let (r, s) = session_from(
        &env.app,
        "/api/v1/auth/setup",
        json!({ "token": token, "password": format!("{name} password") }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    (id, s.unwrap())
}

/// Makes a token with one scope rule and returns (id, token).
async fn make(env: &Env, s: &Session, pattern: &str, perms: Value) -> (i64, String) {
    let r = s
        .post(
            &env.app,
            "/api/v1/me/tokens",
            json!({ "name": format!("{pattern} {perms}"),
                    "scope": [{ "pattern": pattern, "permissions": perms }],
                    "expires_days": 30 }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let j = r.json();
    (
        j["id"].as_i64().unwrap(),
        j["token"].as_str().unwrap().to_string(),
    )
}

async fn bearer(env: &Env, token: &str, method: &str, uri: &str, body: Value) -> Reply {
    let auth = format!("Bearer {token}");
    send(
        &env.app,
        method,
        uri,
        &[
            ("authorization", &auth),
            ("content-type", "application/json"),
        ],
        if body.is_null() {
            String::new()
        } else {
            body.to_string()
        },
    )
    .await
}

fn paths(files: &Value) -> Vec<&str> {
    files["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn tokens_act_within_their_scope() {
    let env = setup().await;
    let (_bob_id, bob) = user(&env, "bob").await;
    let (id, read_scorn) = make(&env, &bob, "maps/scorn/**", json!(["read"])).await;
    assert!(read_scorn.starts_with("cfc_") && read_scorn.len() == 68);

    // The list shows the token, but never the token itself again.
    let list = bob.get(&env.app, "/api/v1/me/tokens").await.json();
    assert_eq!(list["tokens"][0]["id"], id);
    assert_eq!(
        list["tokens"][0]["scope"],
        json!([{ "pattern": "maps/scorn/**", "permissions": ["read"] }])
    );
    assert!(list["tokens"][0]["expires_at"].is_string());
    assert!(!list.to_string().contains(&read_scorn));

    // Only what the scope covers.
    let r = bearer(&env, &read_scorn, "GET", "/api/v1/files", Value::Null).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(paths(&r.json()), ["maps/scorn/town"]);
    for (uri, status) in [
        ("/api/v1/content/maps/scorn/town", StatusCode::OK),
        ("/api/v1/content/maps/test/small", StatusCode::NOT_FOUND),
    ] {
        let r = bearer(&env, &read_scorn, "GET", uri, Value::Null).await;
        assert_eq!(r.status, status, "{uri}");
    }
    let perms = bearer(
        &env,
        &read_scorn,
        "GET",
        "/api/v1/auth/permissions?path=maps/scorn/town",
        Value::Null,
    )
    .await
    .json();
    assert_eq!(perms["permissions"], json!(["read"]));
    // Bob may edit, but this token may not.
    let r = bearer(
        &env,
        &read_scorn,
        "POST",
        "/api/v1/copies",
        json!({ "path": "maps/scorn/town" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);

    // A token with edit starts a copy, and needs no CSRF token.
    let (_, edit) = make(&env, &bob, "maps/**", json!(["read", "edit"])).await;
    let r = bearer(
        &env,
        &edit,
        "POST",
        "/api/v1/copies",
        json!({ "path": "maps/scorn/town" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);

    // The scope cannot add to the user's own rights.
    let (_, everything) = make(&env, &bob, "**", json!(["read", "commit"])).await;
    let r = bearer(
        &env,
        &everything,
        "GET",
        "/api/v1/content/lib/config/motd",
        Value::Null,
    )
    .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let perms = bearer(
        &env,
        &everything,
        "GET",
        "/api/v1/auth/permissions?path=maps/scorn/town",
        Value::Null,
    )
    .await
    .json();
    assert_eq!(perms["permissions"], json!(["read"]));

    // Who the token acts for.
    let me = bearer(&env, &read_scorn, "GET", "/api/v1/auth/me", Value::Null)
        .await
        .json();
    assert_eq!(me["name"], "bob");
    assert_eq!(me["csrf"], Value::Null);
}

#[tokio::test]
async fn tokens_cannot_administer_or_change_the_account() {
    let env = setup().await;
    let (_, token) = make(&env, &env.admin, "maps/**", json!(["read", "edit"])).await;
    // An administrator's token reads what its scope covers, no more.
    let r = bearer(&env, &token, "GET", "/api/v1/files", Value::Null).await;
    assert_eq!(paths(&r.json()), ["maps/scorn/town", "maps/test/small"]);
    let r = bearer(
        &env,
        &token,
        "GET",
        "/api/v1/content/lib/config/motd",
        Value::Null,
    )
    .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let me = bearer(&env, &token, "GET", "/api/v1/auth/me", Value::Null)
        .await
        .json();
    assert_eq!(me["is_admin"], false);
    assert_eq!(me["can_grant"], false);
    for (method, uri, body) in [
        ("GET", "/api/v1/users", Value::Null),
        ("GET", "/api/v1/events", Value::Null),
        (
            "POST",
            "/api/v1/grants",
            json!({ "group_id": 1, "pattern": "maps/**", "permissions": ["read"] }),
        ),
        ("GET", "/api/v1/me/tokens", Value::Null),
        (
            "POST",
            "/api/v1/me/tokens",
            json!({ "name": "x", "scope": [{ "pattern": "**", "permissions": ["read"] }] }),
        ),
        (
            "POST",
            "/api/v1/auth/password",
            json!({ "current": ADMIN_PW, "new": "a new password" }),
        ),
        ("DELETE", "/api/v1/auth/password", Value::Null),
        ("POST", "/api/v1/me/passkeys/options", json!({})),
    ] {
        let r = bearer(&env, &token, method, uri, body).await;
        assert!(
            matches!(
                r.status,
                StatusCode::FORBIDDEN | StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND
            ),
            "{method} {uri}: {} {}",
            r.status,
            r.body
        );
    }
    // The password still works.
    login(&env.app, "local", ADMIN_PW).await;
}

#[tokio::test]
async fn bad_revoked_and_expired_tokens_are_refused() {
    let env = setup().await;
    let (bob_id, bob) = user(&env, "bob").await;
    let (id, token) = make(&env, &bob, "maps/**", json!(["read"])).await;
    let ok = |t: String| {
        let env = &env;
        async move {
            bearer(env, &t, "GET", "/api/v1/files", Value::Null)
                .await
                .status
        }
    };
    assert_eq!(ok(token.clone()).await, StatusCode::OK);

    // A wrong token is refused, even with a good session cookie beside it.
    let wrong = format!("cfc_{}", "0".repeat(64));
    assert_eq!(ok(wrong.clone()).await, StatusCode::UNAUTHORIZED);
    assert_eq!(ok("nonsense".into()).await, StatusCode::UNAUTHORIZED);
    let auth = format!("Bearer {wrong}");
    let r = send(
        &env.app,
        "GET",
        "/api/v1/files",
        &[("authorization", &auth), ("cookie", &bob.cookie)],
        String::new(),
    )
    .await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);

    // Disabled users' tokens stop working, and work again when enabled.
    sqlx::query("UPDATE user SET disabled = 1 WHERE id = ?")
        .bind(bob_id)
        .execute(&env.pool)
        .await
        .unwrap();
    assert_eq!(ok(token.clone()).await, StatusCode::UNAUTHORIZED);
    sqlx::query("UPDATE user SET disabled = 0 WHERE id = ?")
        .bind(bob_id)
        .execute(&env.pool)
        .await
        .unwrap();
    assert_eq!(ok(token.clone()).await, StatusCode::OK);
    let last: Option<String> =
        sqlx::query_scalar("SELECT last_used_at FROM api_token WHERE id = ?")
            .bind(id)
            .fetch_one(&env.pool)
            .await
            .unwrap();
    assert!(last.is_some());

    // Expired tokens.
    sqlx::query("UPDATE api_token SET expires_at = '2000-01-01T00:00:00Z' WHERE id = ?")
        .bind(id)
        .execute(&env.pool)
        .await
        .unwrap();
    assert_eq!(ok(token.clone()).await, StatusCode::UNAUTHORIZED);

    // Revoking: only by the owner.
    let (id, token) = make(&env, &bob, "maps/**", json!(["read"])).await;
    let (_, carol) = user(&env, "carol").await;
    let r = carol
        .send(
            &env.app,
            "DELETE",
            &format!("/api/v1/me/tokens/{id}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    assert_eq!(ok(token.clone()).await, StatusCode::OK);
    let r = bob
        .send(
            &env.app,
            "DELETE",
            &format!("/api/v1/me/tokens/{id}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(ok(token).await, StatusCode::UNAUTHORIZED);

    // An administrator revokes all of a user's tokens.
    let (_, t1) = make(&env, &bob, "maps/**", json!(["read"])).await;
    let r = env.admin.get(&env.app, "/api/v1/users").await.json();
    let bob_row = r
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["name"] == "bob")
        .unwrap()
        .clone();
    assert_eq!(bob_row["tokens"], 2);
    let r = env
        .admin
        .send(
            &env.app,
            "DELETE",
            &format!("/api/v1/users/{bob_id}/tokens"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["revoked"], 2);
    assert_eq!(ok(t1).await, StatusCode::UNAUTHORIZED);
    let r = bob
        .send(
            &env.app,
            "DELETE",
            &format!("/api/v1/users/{bob_id}/tokens"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    // The audit log has them.
    let events = env.admin.get(&env.app, "/api/v1/events").await.json();
    let types: Vec<&str> = events
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["type"].as_str().unwrap())
        .collect();
    for t in ["token_created", "token_revoked", "tokens_revoked"] {
        assert!(types.contains(&t), "{t} in {types:?}");
    }
}

#[tokio::test]
async fn making_a_token_is_checked() {
    let env = setup().await;
    let (bob_id, bob) = user(&env, "bob").await;
    let new = |scope: Value, days: Value| json!({ "name": "agent", "scope": scope, "expires_days": days });
    for (body, why) in [
        (new(json!([]), Value::Null), "no scope"),
        (
            new(
                json!([{ "pattern": "maps/**", "permissions": ["grant"] }]),
                Value::Null,
            ),
            "grant",
        ),
        (
            new(
                json!([{ "pattern": "maps/**", "permissions": [] }]),
                Value::Null,
            ),
            "no permissions",
        ),
        (
            new(
                json!([{ "pattern": "../x", "permissions": ["read"] }]),
                Value::Null,
            ),
            "bad pattern",
        ),
        (
            new(
                json!([{ "pattern": "maps/**", "permissions": ["read"] }]),
                json!(0),
            ),
            "zero days",
        ),
        (
            json!({ "name": " ", "scope": [{ "pattern": "maps/**", "permissions": ["read"] }] }),
            "no name",
        ),
    ] {
        let r = bob.post(&env.app, "/api/v1/me/tokens", body).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{why}: {}", r.body);
    }
    // No end date.
    let r = bob
        .post(
            &env.app,
            "/api/v1/me/tokens",
            new(
                json!([{ "pattern": "maps/**", "permissions": ["read"] }]),
                Value::Null,
            ),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(r.json()["expires_at"], Value::Null);

    // A session that signed in a while ago confirms first.
    sqlx::query("UPDATE session SET authenticated_at = '2000-01-01T00:00:00Z' WHERE user_id = ?")
        .bind(bob_id)
        .execute(&env.pool)
        .await
        .unwrap();
    let body = new(
        json!([{ "pattern": "maps/**", "permissions": ["read"] }]),
        Value::Null,
    );
    let r = bob.post(&env.app, "/api/v1/me/tokens", body.clone()).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    assert_eq!(
        bob.get(&env.app, "/api/v1/me/tokens").await.json()["fresh"],
        false
    );
    let r = bob
        .post(
            &env.app,
            "/api/v1/auth/confirm",
            json!({ "password": "bob password" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    let r = bob.post(&env.app, "/api/v1/me/tokens", body).await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
}

/// Makes a token for metrics (as `s`) and returns the reply.
async fn make_metrics(env: &Env, s: &Session) -> Reply {
    s.post(
        &env.app,
        "/api/v1/me/tokens",
        json!({ "name": "prometheus", "metrics": true, "expires_days": 30 }),
    )
    .await
}

#[tokio::test]
async fn metrics_need_a_metrics_token() {
    let env = setup().await;

    // No header: told to send a token. A session does not open it.
    let r = get(&env.app, "/metrics").await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    assert_eq!(r.www_authenticate.as_deref(), Some("Bearer"));
    let r = env.admin.get(&env.app, "/metrics").await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);

    // A path token is not for metrics.
    let (_, path_token) = make(&env, &env.admin, "**", json!(["read"])).await;
    let r = bearer(&env, &path_token, "GET", "/metrics", Value::Null).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);

    // Only administrators make one.
    let (_, bob) = user(&env, "bob").await;
    let r = make_metrics(&env, &bob).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    // Not both for metrics and a sync profile.
    let r = env
        .admin
        .post(
            &env.app,
            "/api/v1/me/tokens",
            json!({ "name": "x", "metrics": true, "sync_profile": 1 }),
        )
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);

    // An administrator's metrics token reads the metrics, and only those.
    let r = make_metrics(&env, &env.admin).await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(r.json()["metrics"], true);
    assert_eq!(r.json()["scope"], json!([]));
    let token = r.json()["token"].as_str().unwrap().to_string();
    let r = bearer(&env, &token, "GET", "/metrics", Value::Null).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert!(r.body.contains("# TYPE "), "{}", r.body);
    let r = bearer(&env, &token, "GET", "/api/v1/files", Value::Null).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    assert!(r.body.contains("metrics only"), "{}", r.body);
    let list = env.admin.get(&env.app, "/api/v1/me/tokens").await.json();
    assert!(
        list["tokens"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["metrics"] == true)
    );

    // Once the user is no administrator, it stops.
    sqlx::query("UPDATE user SET is_admin = 0 WHERE id = 1")
        .execute(&env.pool)
        .await
        .unwrap();
    let r = bearer(&env, &token, "GET", "/metrics", Value::Null).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
}

#[tokio::test]
async fn metrics_are_open_without_accounts() {
    let dir = tempfile::tempdir().unwrap();
    let app = app_with(&dir.path().join("data"), "single_user = true\n").await;
    let r = get(&app, "/metrics").await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert!(r.body.contains("# TYPE "), "{}", r.body);
}
