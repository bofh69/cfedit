//! Private copies: start, save, conflict detection, restore, discard.

mod common;
use axum::body::Body;
use axum::http::StatusCode;
use common::*;
use serde_json::json;

const MAP: &str = "arch map\nname Test\nwidth 2\nheight 1\nend\narch grass\nend\n";

#[tokio::test]
async fn notices_changes_in_git() {
    let (dir, app, _) = setup().await;
    let repo = dir.path().join("repo");
    // Another file changes: the copy's file is unchanged.
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    let id = r.json()["id"].as_i64().unwrap();
    commit_file(&repo, "test/other", "x\n", "Other file");
    let d = get(&app, &format!("/api/v1/copies/{id}")).await.json();
    assert_eq!(d["changed_in_git"], false);
    // The file itself changes.
    commit_file(
        &repo,
        "test/small",
        &MAP.replace("Test", "Renamed"),
        "Rename",
    );
    let d = get(&app, &format!("/api/v1/copies/{id}")).await.json();
    assert_eq!(d["changed_in_git"], true);
}

#[tokio::test]
async fn brings_in_changes_from_git() {
    let (dir, app, _) = setup().await;
    let repo = dir.path().join("repo");
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    let id = r.json()["id"].as_i64().unwrap();
    // Our edit: the floor. Git's edit: the name, a few lines away.
    let ours = MAP.replace("arch grass", "arch stone");
    assert_eq!(
        save(&app, id, Some("1"), &ours).await.status,
        StatusCode::CREATED
    );
    let head = commit_file(
        &repo,
        "test/small",
        &MAP.replace("name Test", "name Renamed"),
        "Rename",
    );

    let r = post_json(&app, &format!("/api/v1/copies/{id}/rebase"), json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["origin_commit"], head);
    assert_eq!(r.json()["version"]["number"], 3);
    let text = get(&app, &format!("/api/v1/copies/{id}/content"))
        .await
        .body;
    assert_eq!(text, ours.replace("name Test", "name Renamed"));
    let d = get(&app, &format!("/api/v1/copies/{id}")).await.json();
    assert_eq!(d["changed_in_git"], false);

    // Nothing new: no new version.
    let r = post_json(&app, &format!("/api/v1/copies/{id}/rebase"), json!({})).await;
    assert_eq!(r.status, StatusCode::OK);
    assert!(r.json()["version"].is_null());
}

#[tokio::test]
async fn objects_added_on_both_sides_are_kept() {
    let (dir, app, _) = setup().await;
    let repo = dir.path().join("repo");
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    let id = r.json()["id"].as_i64().unwrap();
    let ours = format!("{MAP}arch chest\nx 1\nend\n");
    assert_eq!(
        save(&app, id, Some("1"), &ours).await.status,
        StatusCode::CREATED
    );
    commit_file(
        &repo,
        "test/small",
        &format!("{MAP}arch wall\nend\n"),
        "Add wall",
    );

    let r = post_json(&app, &format!("/api/v1/copies/{id}/rebase"), json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let text = get(&app, &format!("/api/v1/copies/{id}/content"))
        .await
        .body;
    // The wall goes with the rest of its tile.
    assert_eq!(text, format!("{MAP}arch wall\nend\narch chest\nx 1\nend\n"));
}

#[tokio::test]
async fn stacks_and_comments_changed_in_git_are_kept() {
    let (dir, app, _) = setup().await;
    let repo = dir.path().join("repo");
    let base = format!("{MAP}arch orc\nhp 5\nend\n");
    commit_file(&repo, "test/small", &base, "Add an orc");
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    let id = r.json()["id"].as_i64().unwrap();
    assert_eq!(
        save(&app, id, Some("1"), &base.replace("hp 5", "hp 7"))
            .await
            .status,
        StatusCode::CREATED
    );
    // A new floor under the orc we changed, and a comment.
    let theirs = base.replace("arch grass\nend\n", "arch sand\nend\n# mean\n");
    commit_file(&repo, "test/small", &theirs, "New floor");

    let r = post_json(&app, &format!("/api/v1/copies/{id}/rebase"), json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let text = get(&app, &format!("/api/v1/copies/{id}/content"))
        .await
        .body;
    assert_eq!(text, theirs.replace("hp 5", "hp 7"));
}

#[tokio::test]
async fn conflicting_changes_change_nothing() {
    let (dir, app, origin) = setup().await;
    let repo = dir.path().join("repo");
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    let id = r.json()["id"].as_i64().unwrap();
    let ours = MAP.replace("width 2", "width 3");
    assert_eq!(
        save(&app, id, Some("1"), &ours).await.status,
        StatusCode::CREATED
    );
    commit_file(
        &repo,
        "test/small",
        &MAP.replace("width 2", "width 4"),
        "Widen",
    );

    let r = post_json(&app, &format!("/api/v1/copies/{id}/rebase"), json!({})).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    assert_eq!(r.json()["conflicts"], 1);
    assert!(
        r.json()["details"][0]
            .as_str()
            .unwrap()
            .contains("the map header was changed both in git and by you")
    );
    assert_eq!(
        get(&app, &format!("/api/v1/copies/{id}/content"))
            .await
            .body,
        ours
    );
    let d = get(&app, &format!("/api/v1/copies/{id}")).await.json();
    assert_eq!(d["origin_commit"], origin);
    assert_eq!(d["current"]["number"], 2);
}

#[tokio::test]
async fn cannot_rebase_a_file_deleted_in_git() {
    let (dir, app, origin) = setup().await;
    let repo = dir.path().join("repo");
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    let id = r.json()["id"].as_i64().unwrap();
    let ours = MAP.replace("arch grass", "arch stone");
    assert_eq!(
        save(&app, id, Some("1"), &ours).await.status,
        StatusCode::CREATED
    );
    git(&repo, &["rm", "-q", "test/small"]);
    git(&repo, &["commit", "-q", "-m", "Delete the map"]);

    let r = post_json(&app, &format!("/api/v1/copies/{id}/rebase"), json!({})).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    assert!(r.json()["error"].as_str().unwrap().contains("deleted"));
    // Nothing changed: same content, same starting point, no new version.
    assert_eq!(
        get(&app, &format!("/api/v1/copies/{id}/content"))
            .await
            .body,
        ours
    );
    let d = get(&app, &format!("/api/v1/copies/{id}")).await.json();
    assert_eq!(d["origin_commit"], origin);
    assert_eq!(d["current"]["number"], 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_creates_at_once_make_one_copy() {
    let (_dir, app, _) = setup().await;
    let create = || post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" }));
    let (a, b) = tokio::join!(create(), create());
    let mut replies = [a, b];
    replies.sort_by_key(|r| r.status);
    let (created, refused) = (&replies[0], &replies[1]);
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);
    assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.body);
    // The loser names the winner's copy, which has its first version.
    let id = created.json()["id"].as_i64().unwrap();
    assert_eq!(refused.json()["copy_id"], id);
    let d = get(&app, &format!("/api/v1/copies/{id}")).await.json();
    assert_eq!(d["current"]["number"], 1);
}

async fn setup() -> (tempfile::TempDir, axum::Router, String) {
    let dir = tempfile::tempdir().unwrap();
    let repo = dir.path().join("repo");
    std::fs::create_dir(&repo).unwrap();
    git(&repo, &["init", "-q"]);
    let head = commit_file(&repo, "test/small", MAP, "Add map");
    let app = app_for(
        &dir.path().join("data"),
        &format!(
            "[[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\n",
            repo.display().to_string()
        ),
    )
    .await;
    (dir, app, head)
}

async fn save(app: &axum::Router, id: i64, if_match: Option<&str>, body: &str) -> Reply {
    let mut headers = vec![("content-type", "text/plain")];
    if let Some(v) = if_match {
        headers.push(("if-match", v));
    }
    send(
        app,
        "POST",
        &format!("/api/v1/copies/{id}/versions?message=Widen"),
        &headers,
        Body::from(body.to_string()),
    )
    .await
}

#[tokio::test]
async fn copy_lifecycle() {
    let (_dir, app, head) = setup().await;

    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let copy = r.json();
    let id = copy["id"].as_i64().unwrap();
    assert_eq!(copy["origin_commit"], head);
    assert_eq!(copy["current"]["number"], 1);

    // A second copy of the same file points at the first.
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    assert_eq!(r.json()["copy_id"], id);

    assert_eq!(
        get(&app, &format!("/api/v1/copies/{id}/content"))
            .await
            .body,
        MAP
    );

    let edited = MAP.replace("width 2", "width 3");
    assert_eq!(
        save(&app, id, None, &edited).await.status,
        StatusCode::PRECONDITION_REQUIRED
    );
    assert_eq!(
        save(&app, id, Some("0"), &edited).await.status,
        StatusCode::CONFLICT
    );
    let r = save(&app, id, Some("1"), &edited).await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(r.json()["number"], 2);
    assert_eq!(r.json()["message"], "Widen");
    // Saving the same bytes again is refused.
    assert_eq!(
        save(&app, id, Some("2"), &edited).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let map = get(&app, &format!("/api/v1/copies/{id}/map")).await.json();
    assert_eq!(map["width"], 3);
    let old = get(&app, &format!("/api/v1/copies/{id}/map?version=1"))
        .await
        .json();
    assert_eq!(old["width"], 2);

    let r = post_json(
        &app,
        &format!("/api/v1/copies/{id}/restore"),
        json!({ "version": 1 }),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED);
    assert_eq!(r.json()["number"], 3);
    assert_eq!(
        get(&app, &format!("/api/v1/copies/{id}/content"))
            .await
            .body,
        MAP
    );

    let detail = get(&app, &format!("/api/v1/copies/{id}")).await.json();
    let numbers: Vec<_> = detail["versions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["number"].clone())
        .collect();
    assert_eq!(numbers, [json!(3), json!(2), json!(1)]);
    assert_eq!(detail["latest_commit"], head);
    assert_eq!(detail["changed_in_git"], false);

    let list = get(&app, "/api/v1/copies").await.json();
    assert_eq!(list.as_array().unwrap().len(), 1);

    let r = send(
        &app,
        "DELETE",
        &format!("/api/v1/copies/{id}"),
        &[],
        Body::empty(),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(
        get(&app, &format!("/api/v1/copies/{id}")).await.status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn parse_unsaved_map_text() {
    let (_dir, app, _) = setup().await;
    let r = send(&app, "POST", "/api/v1/parse/map", &[], Body::from(MAP)).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.json()["name"], "Test");
    let r = send(
        &app,
        "POST",
        "/api/v1/parse/map",
        &[],
        Body::from("arch map\nmsg\n"),
    )
    .await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(r.json()["error"].as_str().unwrap().contains("line 2"));
}

#[tokio::test]
async fn new_files_and_bad_requests() {
    let (_dir, app, _) = setup().await;

    let r = post_json(
        &app,
        "/api/v1/copies",
        json!({ "path": "maps/test/small", "new": true }),
    )
    .await;
    assert_eq!(r.status, StatusCode::CONFLICT, "existing file");

    let r = post_json(
        &app,
        "/api/v1/copies",
        json!({ "path": "maps/test/new_map", "new": true, "content": MAP }),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert!(r.json()["origin_commit"].is_null());

    // An image comes as base64.
    let r = post_json(
        &app,
        "/api/v1/copies",
        json!({ "path": "maps/test/new.base.111.png", "new": true, "content_base64": "aGVsbG8=" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["id"].as_i64().unwrap();
    assert_eq!(
        get(&app, &format!("/api/v1/copies/{id}/content"))
            .await
            .body,
        "hello"
    );
    for bad in [
        json!({ "path": "maps/test/b.png", "new": true, "content_base64": "%%" }),
        json!({ "path": "maps/test/c.png", "new": true, "content": "x", "content_base64": "eA==" }),
        json!({ "path": "maps/test/small", "content_base64": "eA==" }),
    ] {
        let r = post_json(&app, "/api/v1/copies", bad).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
    }

    let r = post_json(
        &app,
        "/api/v1/copies",
        json!({ "path": "maps/test/small", "commit": "HEAD" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = post_json(
        &app,
        "/api/v1/copies",
        json!({ "path": "maps/test/small", "commit": "deadbeef" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/nope" })).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let r = post_json(
        &app,
        "/api/v1/copies",
        json!({ "path": "maps/.gitignore", "new": true }),
    )
    .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND, "no copies of dot files");
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/../x" })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn metrics() {
    let (_dir, app, _head) = setup().await;
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    let id = r.json()["id"].as_i64().unwrap();
    let edited = MAP.replace("width 2", "width 3");
    assert_eq!(
        save(&app, id, Some("1"), &edited).await.status,
        StatusCode::CREATED
    );
    assert_eq!(
        save(&app, id, Some("1"), &edited).await.status,
        StatusCode::CONFLICT
    );
    get(&app, "/api/v1/nowhere").await;

    let r = get(&app, "/metrics").await;
    assert_eq!(r.status, StatusCode::OK);
    let m = r.body;
    for line in [
        r#"crossfire_creator_http_requests_total{method="POST",route="/api/v1/copies",status="201"} 1"#,
        r#"crossfire_creator_http_requests_total{method="POST",route="/api/v1/copies/{id}/versions",status="201"} 1"#,
        r#"crossfire_creator_http_requests_total{method="POST",route="/api/v1/copies/{id}/versions",status="409"} 1"#,
        r#"crossfire_creator_http_request_duration_seconds_count{route="/api/v1/copies/{id}/versions"} 2"#,
        r#"crossfire_creator_copy_versions_total{reason="save"} 1"#,
        r#"crossfire_creator_copy_versions_total{reason="start"} 1"#,
        r#"crossfire_creator_copies{state="open"} 1"#,
        r#"crossfire_creator_git_fetches_total{repository="crossfire-maps",result="ok"} 0"#,
    ] {
        assert!(m.lines().any(|l| l == line), "missing {line} in\n{m}");
    }
    // Paths that match no route are not counted, so they cannot make up
    // new series.
    assert!(!m.contains("nowhere"), "{m}");
}

#[tokio::test]
async fn metrics_can_be_turned_off() {
    let dir = tempfile::tempdir().unwrap();
    let app = app_for(&dir.path().join("data"), "metrics = false\n").await;
    assert_eq!(get(&app, "/metrics").await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn overlay_stays_with_the_copy() {
    let (_dir, app, _head) = setup().await;
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/small" })).await;
    let id = r.json()["id"].as_i64().unwrap();
    let url = format!("/api/v1/copies/{id}/overlay");
    assert_eq!(get(&app, &url).await.body, "{}");

    let put = |body: &'static str| {
        let app = app.clone();
        let url = url.clone();
        async move {
            send(
                &app,
                "PUT",
                &url,
                &[("content-type", "application/json")],
                body,
            )
            .await
            .status
        }
    };
    assert_eq!(put(r#"{"cells":{"0,0":7}}"#).await, StatusCode::NO_CONTENT);
    assert_eq!(get(&app, &url).await.json()["cells"]["0,0"], 7);
    assert_eq!(put("[1, 2]").await, StatusCode::BAD_REQUEST);
    assert_eq!(put("not json").await, StatusCode::BAD_REQUEST);
    assert_eq!(get(&app, &url).await.json()["cells"]["0,0"], 7);

    // Discarding the copy takes the overlay with it.
    let r = send(
        &app,
        "DELETE",
        &format!("/api/v1/copies/{id}"),
        &[],
        Body::empty(),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(get(&app, &url).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn checks_a_version() {
    let (_dir, app, _) = setup().await;
    // An exit to a map that is not there, and a wall off the map.
    let map = "arch map\nname T\nwidth 2\nheight 1\nend\n\
        arch exit\ntype 66\nslaying /test/later\nend\n\
        arch wall\nx 5\nend\n";
    let r = post_json(
        &app,
        "/api/v1/copies",
        json!({ "path": "maps/test/checked", "new": true, "content": map }),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["id"].as_i64().unwrap();
    let r = get(&app, &format!("/api/v1/copies/{id}/check")).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(
        r.json(),
        json!({ "version": 1, "problems": [
            { "line": 8, "level": "warning", "message": "The exit leads to maps/test/later, which does not exist." },
            { "line": 10, "level": "error", "message": "wall is at 5, 0, outside the map (2 × 1)." },
        ]})
    );
    // A new map in another copy counts as existing.
    let r = post_json(
        &app,
        "/api/v1/copies",
        json!({ "path": "maps/test/later", "new": true, "content": MAP }),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let r = get(&app, &format!("/api/v1/copies/{id}/check")).await;
    assert_eq!(r.json()["problems"].as_array().unwrap().len(), 1);
    // An existing map in git is fine too; a dialogue that is not JSON is not.
    let r = post_json(
        &app,
        "/api/v1/copies",
        json!({ "path": "maps/test/x.msg", "new": true, "content": "{\n  \"rules\": [,]\n}\n" }),
    )
    .await;
    let id = r.json()["id"].as_i64().unwrap();
    let r = get(&app, &format!("/api/v1/copies/{id}/check?version=1")).await;
    assert_eq!(r.json()["problems"][0]["line"], 2);
    assert_eq!(r.json()["problems"][0]["level"], "error");
}

#[tokio::test]
async fn files_that_are_not_utf_8_say_so() {
    let (dir, app, _) = setup().await;
    let repo = dir.path().join("repo");
    // A Latin-1 map: "é" is the one byte 0xe9.
    let mut lobby = b"arch map\nname Caf".to_vec();
    lobby.extend([0xe9, b'\n']);
    lobby.extend(b"width 1\nheight 1\nend\n");
    std::fs::create_dir_all(repo.join("test")).unwrap();
    std::fs::write(repo.join("test/lobby"), &lobby).unwrap();
    git(&repo, &["add", "test/lobby"]);
    git(&repo, &["commit", "-q", "-m", "Lobby"]);

    let r = get(&app, "/api/v1/map/maps/test/lobby").await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);
    let error = r.json()["error"].as_str().unwrap().to_string();
    assert!(error.contains("not UTF-8"), "{error}");
    assert!(error.contains("line 2 has the byte 0xe9"), "{error}");
    assert!(error.contains("Latin-1"), "{error}");

    // No copy of it: editing it as UTF-8 would change it.
    let r = post_json(&app, "/api/v1/copies", json!({ "path": "maps/test/lobby" })).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);
    assert!(r.body.contains("line 2 has the byte 0xe9"), "{}", r.body);
}
