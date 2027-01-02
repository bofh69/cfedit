//! Each user's settings for the web client: kept per user, as JSON, within
//! limits, and not for API tokens.

mod common;
use axum::http::StatusCode;
use common::*;
use serde_json::{Value, json};

const ADMIN_PW: &str = "admin password";

async fn setup() -> (tempfile::TempDir, axum::Router, Session) {
    let dir = tempfile::tempdir().unwrap();
    let maps = dir.path().join("maps");
    std::fs::create_dir(&maps).unwrap();
    git(&maps, &["init", "-q"]);
    commit_file(&maps, "test/small", "arch map\nend\n", "Add map");
    let data = dir.path().join("data");
    let repos = format!(
        "[[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\n",
        maps.display().to_string()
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
    (dir, app, admin)
}

async fn new_user(app: &axum::Router, admin: &Session, name: &str) -> Session {
    let r = admin
        .post(app, "/api/v1/users", json!({ "name": name }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let token = r.json()["setup_token"].as_str().unwrap().to_string();
    let (r, s) = session_from(
        app,
        "/api/v1/auth/setup",
        json!({ "token": token, "password": format!("{name} password") }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    s.unwrap()
}

#[tokio::test]
async fn settings_are_kept_per_user() {
    let (_dir, app, admin) = setup().await;
    let bob = new_user(&app, &admin, "bob").await;
    assert_eq!(
        admin.get(&app, "/api/v1/me/settings").await.json(),
        json!({})
    );
    let off = json!(["unreachable", "levels"]);
    let r = admin
        .send(&app, "PUT", "/api/v1/me/settings/checks.off", off.clone())
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    assert_eq!(
        admin.get(&app, "/api/v1/me/settings").await.json(),
        json!({ "checks.off": off })
    );
    // Another user has their own.
    assert_eq!(bob.get(&app, "/api/v1/me/settings").await.json(), json!({}));
    // A new value replaces the old one; a new sign-in sees it.
    admin
        .send(&app, "PUT", "/api/v1/me/settings/checks.off", json!([]))
        .await;
    let again = login(&app, "local", ADMIN_PW).await;
    assert_eq!(
        again.get(&app, "/api/v1/me/settings").await.json(),
        json!({ "checks.off": [] })
    );
    let r = admin
        .send(
            &app,
            "DELETE",
            "/api/v1/me/settings/checks.off",
            Value::Null,
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(
        admin.get(&app, "/api/v1/me/settings").await.json(),
        json!({})
    );
}

#[tokio::test]
async fn settings_are_checked() {
    let (_dir, app, admin) = setup().await;
    let put = |key: &str, v: Value| {
        let uri = format!("/api/v1/me/settings/{key}");
        let admin = &admin;
        let app = &app;
        async move { admin.send(app, "PUT", &uri, v).await.status }
    };
    assert_eq!(put("Bad", json!(1)).await, StatusCode::BAD_REQUEST);
    assert_eq!(
        put("big", json!("x".repeat(17 * 1024))).await,
        StatusCode::BAD_REQUEST
    );
    for n in 0..100 {
        assert_eq!(
            put(&format!("k{n}"), json!(n)).await,
            StatusCode::NO_CONTENT
        );
    }
    assert_eq!(put("one-more", json!(1)).await, StatusCode::CONFLICT);
    // Changing one that exists is still fine.
    assert_eq!(put("k1", json!("x")).await, StatusCode::NO_CONTENT);
    // Without a session, nothing.
    assert_eq!(
        get(&app, "/api/v1/me/settings").await.status,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn api_tokens_cannot_use_settings() {
    let (_dir, app, admin) = setup().await;
    let r = admin
        .post(
            &app,
            "/api/v1/me/tokens",
            json!({ "name": "t", "scope": [{ "pattern": "maps/**", "permissions": ["read"] }] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let auth = format!("Bearer {}", r.json()["token"].as_str().unwrap());
    let headers = [
        ("authorization", auth.as_str()),
        ("content-type", "application/json"),
    ];
    let r = send(&app, "GET", "/api/v1/me/settings", &headers, String::new()).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = send(
        &app,
        "PUT",
        "/api/v1/me/settings/x",
        &headers,
        "1".to_string(),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
}
