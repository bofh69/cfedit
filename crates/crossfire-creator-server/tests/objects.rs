//! Editor objects: create, list, change with a version check, delete and
//! restore.

mod common;
use axum::http::StatusCode;
use common::*;
use serde_json::json;

async fn setup() -> (tempfile::TempDir, axum::Router) {
    let dir = tempfile::tempdir().unwrap();
    let repo = dir.path().join("repo");
    std::fs::create_dir(&repo).unwrap();
    git(&repo, &["init", "-q"]);
    commit_file(&repo, "x", "x\n", "Add");
    let app = app_for(
        &dir.path().join("data"),
        &format!(
            "[[repository]]\nname = \"maps\"\npath = {:?}\nmount = \"maps\"\n",
            repo.display().to_string()
        ),
    )
    .await;
    (dir, app)
}

async fn put_json(app: &axum::Router, uri: &str, body: serde_json::Value) -> Reply {
    send(
        app,
        "PUT",
        uri,
        &[("content-type", "application/json")],
        body.to_string(),
    )
    .await
}

#[tokio::test]
async fn creates_lists_changes_and_deletes() {
    let (_dir, app) = setup().await;
    let data = json!({ "entries": [{ "arch": "grass", "weight": 3 }] });
    let r = post_json(
        &app,
        "/api/v1/editor-objects",
        json!({ "kind": "random", "name": " Grass ", "data": data }),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let o = r.json();
    let id = o["id"].as_i64().unwrap();
    assert_eq!(o["name"], "Grass");
    assert_eq!(o["mine"], true);
    assert_eq!(o["shared"], false);
    assert_eq!(o["data"], data);
    assert_eq!(o["version"], 1);

    let all = get(&app, "/api/v1/editor-objects?kind=random").await.json();
    assert_eq!(all.as_array().unwrap().len(), 1);
    let none = get(&app, "/api/v1/editor-objects?kind=prefab").await.json();
    assert_eq!(none.as_array().unwrap().len(), 0);

    let uri = format!("/api/v1/editor-objects/{id}");
    let change = |version: i64| json!({ "name": "Grass 2", "shared": true, "data": { "entries": [] }, "version": version });
    let r = put_json(&app, &uri, change(1)).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["version"], 2);
    assert_eq!(r.json()["shared"], true);
    // A change made to the old version is refused.
    let r = put_json(&app, &uri, change(1)).await;
    assert_eq!(r.status, StatusCode::CONFLICT);

    let r = send(&app, "DELETE", &uri, &[], axum::body::Body::empty()).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(get(&app, &uri).await.status, StatusCode::NOT_FOUND);
    let all = get(&app, "/api/v1/editor-objects").await.json();
    assert_eq!(all.as_array().unwrap().len(), 0);

    // Undoing the deletion brings it back with its id and data.
    let restore = format!("{uri}/restore");
    let r = post_json(&app, &restore, json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["id"], id);
    assert_eq!(r.json()["name"], "Grass 2");
    assert_eq!(get(&app, &uri).await.status, StatusCode::OK);
    // Only a deleted object can be restored.
    let r = post_json(&app, &restore, json!({})).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn rejects_bad_objects() {
    let (_dir, app) = setup().await;
    for body in [
        json!({ "kind": "spell", "name": "x", "data": {} }),
        json!({ "kind": "random", "name": "  ", "data": {} }),
        json!({ "kind": "random", "name": "x", "data": [1] }),
    ] {
        let r = post_json(&app, "/api/v1/editor-objects", body).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
    }
    let r = get(&app, "/api/v1/editor-objects?kind=spell").await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    // axum's own rejections answer in the same JSON shape.
    for r in [
        send(
            &app,
            "POST",
            "/api/v1/editor-objects",
            &[("content-type", "application/json")],
            "{not json",
        )
        .await,
        get(&app, "/api/v1/editor-objects/abc").await,
    ] {
        assert!(r.status.is_client_error(), "{}", r.body);
        assert!(r.json()["error"].is_string(), "{}", r.body);
    }
}

#[tokio::test]
async fn content_types_and_examples() {
    let (_dir, app) = setup().await;
    for kind in ["content", "example"] {
        let r = post_json(
            &app,
            "/api/v1/editor-objects",
            json!({ "kind": kind, "name": "Wood floor", "data": {} }),
        )
        .await;
        assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
        let r = get(&app, &format!("/api/v1/editor-objects?kind={kind}")).await;
        assert_eq!(r.json().as_array().unwrap().len(), 1);
    }
}
