//! API tests against a throw-away git repository.

use axum::body::Body;
use axum::http::{Request, StatusCode};
use cfedit_server::config::Config;
use http_body_util::BodyExt;
use std::process::Command;
use tower::ServiceExt;

const MAP: &str =
    "arch map\nname Test map\nwidth 2\nheight 1\nend\narch grass\nend\narch wall\nx 1\nend\n";

fn git(dir: &std::path::Path, args: &[&str]) {
    let ok = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args([
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
        ])
        .args(args)
        .status()
        .unwrap()
        .success();
    assert!(ok, "git {args:?}");
}

fn setup() -> (tempfile::TempDir, axum::Router) {
    let dir = tempfile::tempdir().unwrap();
    let repo = dir.path();
    git(repo, &["init", "-q"]);
    std::fs::create_dir(repo.join("test")).unwrap();
    std::fs::write(repo.join("test/small"), MAP).unwrap();
    std::fs::write(repo.join("README"), "hello\n").unwrap();
    git(repo, &["add", "."]);
    git(repo, &["commit", "-q", "-m", "Add test map"]);
    let config = Config::from_toml(&format!(
        "[[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\n",
        repo.display().to_string()
    ))
    .unwrap();
    let app = cfedit_server::app(&config);
    (dir, app)
}

async fn get(app: &axum::Router, uri: &str) -> (StatusCode, String) {
    let res = app
        .clone()
        .oneshot(Request::get(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let body = res.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8_lossy(&body).into_owned())
}

#[tokio::test]
async fn lists_files() {
    let (_dir, app) = setup();
    let (status, body) = get(&app, "/api/v1/files").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("\"maps/test/small\""), "{body}");
    assert!(body.contains("\"maps/README\""), "{body}");
    let (_, body) = get(&app, "/api/v1/files?q=small").await;
    assert!(!body.contains("README"), "{body}");
}

#[tokio::test]
async fn serves_content_and_map_view() {
    let (_dir, app) = setup();
    let (status, body) = get(&app, "/api/v1/content/maps/test/small").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, MAP);
    let (status, body) = get(&app, "/api/v1/map/maps/test/small").await;
    assert_eq!(status, StatusCode::OK);
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["name"], "Test map");
    assert_eq!(v["objects"][1]["arch"], "wall");
    assert_eq!(v["objects"][1]["x"], 1);
}

#[tokio::test]
async fn history_lists_commits() {
    let (_dir, app) = setup();
    let (status, body) = get(&app, "/api/v1/history/maps/test/small").await;
    assert_eq!(status, StatusCode::OK);
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v[0]["subject"], "Add test map");
    assert_eq!(v[0]["author"], "Test");
}

#[tokio::test]
async fn rejects_bad_input() {
    let (_dir, app) = setup();
    let (status, _) = get(&app, "/api/v1/content/maps/../etc/passwd").await;
    assert!(status == StatusCode::BAD_REQUEST || status == StatusCode::NOT_FOUND);
    let (status, _) = get(&app, "/api/v1/content/maps/test/small?commit=HEAD~1").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = get(&app, "/api/v1/content/maps/nope").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = get(&app, "/api/v1/content/other/test/small").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = get(&app, "/api/v1/map/maps/README").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}
