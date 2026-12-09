//! Review requests: submit, see, comment, approve, ask for changes,
//! reject and withdraw, and what blocks an approval.

mod common;
use axum::body::Body;
use axum::http::StatusCode;
use common::*;
use serde_json::{Value, json};

const MAP: &str = "arch map\nname Test\nwidth 2\nheight 1\nend\narch grass\nend\n";
const ADMIN_PW: &str = "admin password";

async fn invite(app: &axum::Router, admin: &Session, name: &str) -> (i64, Session) {
    let r = admin
        .post(app, "/api/v1/users", json!({ "name": name }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["user"]["id"].as_i64().unwrap();
    let token = r.json()["setup_token"].as_str().unwrap().to_string();
    let (r, s) = session_from(
        app,
        "/api/v1/auth/setup",
        json!({ "token": token, "password": format!("{name} password") }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    (id, s.unwrap())
}

struct World {
    dir: tempfile::TempDir,
    app: axum::Router,
    admin: Session,
    alice: Session,
    bob: Session,
    bob_id: i64,
}

impl World {
    fn repo(&self) -> std::path::PathBuf {
        self.dir.path().join("maps")
    }
}

async fn setup() -> World {
    let dir = tempfile::tempdir().unwrap();
    let maps = dir.path().join("maps");
    std::fs::create_dir(&maps).unwrap();
    git(&maps, &["init", "-q"]);
    commit_file(&maps, "test/small", MAP, "Add map");
    let data = dir.path().join("data");
    let repos = format!(
        "[[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\n",
        maps.display().to_string()
    );
    let app = app_with(&data, &repos).await;
    let store = cfedit_server::store::Store::open(&data).await.unwrap();
    assert!(
        cfedit_server::auth::set_password(&store.pool, 1, ADMIN_PW)
            .await
            .is_ok()
    );
    let admin = login(&app, "local", ADMIN_PW).await;
    let (_, alice) = invite(&app, &admin, "alice").await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    World {
        dir,
        app,
        admin,
        alice,
        bob,
        bob_id,
    }
}

async fn make_reviewer(w: &World) {
    let r = w
        .admin
        .post(
            &w.app,
            "/api/v1/grants",
            json!({ "user_id": w.bob_id, "pattern": "maps/**", "permissions": ["read", "review"] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
}

async fn save(w: &World, s: &Session, id: i64, version: i64, body: &str) -> Reply {
    send(
        &w.app,
        "POST",
        &format!("/api/v1/copies/{id}/versions"),
        &[
            ("cookie", &s.cookie),
            ("x-csrf-token", &s.csrf),
            ("content-type", "text/plain"),
            ("if-match", &version.to_string()),
        ],
        Body::from(body.to_string()),
    )
    .await
}

/// Alice's copy of the map with the floor changed, saved as version 2.
async fn changed_copy(w: &World) -> i64 {
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/test/small" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["id"].as_i64().unwrap();
    let r = save(w, &w.alice, id, 1, &MAP.replace("grass", "stone")).await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    id
}

async fn submit(w: &World, copy: i64) -> Value {
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/requests",
            json!({ "copy_id": copy, "description": "Stone floor" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    r.json()
}

async fn review(w: &World, s: &Session, id: i64, body: Value) -> Reply {
    s.post(&w.app, &format!("/api/v1/requests/{id}/review"), body)
        .await
}

#[tokio::test]
async fn a_request_is_reviewed_and_approved() {
    let w = setup().await;
    let copy = changed_copy(&w).await;

    // Nothing to review in an unchanged copy.
    let r = w
        .bob
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/test/small" }),
        )
        .await;
    let bobs = r.json()["id"].as_i64().unwrap();
    let r = w
        .bob
        .post(&w.app, "/api/v1/requests", json!({ "copy_id": bobs }))
        .await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);
    // Nor someone else's copy.
    let r = w
        .bob
        .post(&w.app, "/api/v1/requests", json!({ "copy_id": copy }))
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);

    let d = submit(&w, copy).await;
    let id = d["id"].as_i64().unwrap();
    assert_eq!(d["state"], "submitted");
    assert_eq!(d["title"], "Change maps/test/small");
    assert_eq!(d["version"], 2);
    assert_eq!(d["mine"], true);
    assert_eq!(d["can_review"], false);
    assert_eq!(d["comments"][0]["kind"], "submit");
    // One open request per copy.
    let r = w
        .alice
        .post(&w.app, "/api/v1/requests", json!({ "copy_id": copy }))
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    assert_eq!(r.json()["request_id"], id);
    // The copy says so, and cannot be discarded.
    let c = w
        .alice
        .get(&w.app, &format!("/api/v1/copies/{copy}"))
        .await
        .json();
    assert_eq!(c["request"]["id"], id);
    let r = w
        .alice
        .send(
            &w.app,
            "DELETE",
            &format!("/api/v1/copies/{copy}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT);

    // The author cannot approve their own request.
    let r = review(
        &w,
        &w.alice,
        id,
        json!({ "action": "approve", "version": 2 }),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    // Bob cannot see it until he may review maps.
    let uri = format!("/api/v1/requests/{id}");
    assert_eq!(w.bob.get(&w.app, &uri).await.status, StatusCode::NOT_FOUND);
    let list = w.bob.get(&w.app, "/api/v1/requests").await.json();
    assert_eq!(list, json!([]));
    make_reviewer(&w).await;
    let list = w.bob.get(&w.app, "/api/v1/requests").await.json();
    assert_eq!(list[0]["id"], id);
    assert_eq!(list[0]["can_review"], true);
    let d = w.bob.get(&w.app, &uri).await.json();
    assert_eq!(d["can_review"], true);
    assert_eq!(d["blockers"], json!([]));
    assert_eq!(d["stale"], false);

    // The changes, against the origin, and both sides of the map.
    let diff = w.bob.get(&w.app, &format!("{uri}/diff")).await.json();
    assert_eq!(diff["version"], 2);
    let changes = &diff["changes"];
    assert_eq!(changes["added"], 1);
    assert_eq!(changes["removed"], 1);
    assert_eq!(changes["structure"]["kind"], "map");
    assert_eq!(changes["structure"]["tiles"][0]["x"], 0);
    let old = w.bob.get(&w.app, &format!("{uri}/content?side=old")).await;
    assert_eq!(old.body, MAP);
    let new = w.bob.get(&w.app, &format!("{uri}/map")).await.json();
    assert_eq!(new["objects"][0]["arch"], "stone");

    // A comment on a tile, a reply, and the thread resolved.
    let r = w
        .bob
        .post(
            &w.app,
            &format!("{uri}/comments"),
            json!({ "body": "Why stone?", "x": 0, "y": 0 }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let cid = r.json()["id"].as_i64().unwrap();
    let r = w
        .alice
        .post(
            &w.app,
            &format!("{uri}/comments"),
            json!({ "body": "It is a cellar.", "parent_id": cid }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let reply = r.json()["id"].as_i64().unwrap();
    // Replies go one level deep.
    let r = w
        .bob
        .post(
            &w.app,
            &format!("{uri}/comments"),
            json!({ "body": "Ok", "parent_id": reply }),
        )
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = w
        .alice
        .post(
            &w.app,
            &format!("{uri}/comments/{cid}/resolve"),
            json!({ "resolved": true }),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    let d = w.bob.get(&w.app, &uri).await.json();
    let c = d["comments"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == cid)
        .unwrap();
    assert_eq!(c["resolved"], true);
    assert_eq!(c["x"], 0);
    assert_eq!(c["version"], 2);

    // Alice saves again while Bob looks: his approval of version 2 fails.
    let r = save(&w, &w.alice, copy, 2, &MAP.replace("grass", "marble")).await;
    assert_eq!(r.status, StatusCode::CREATED);
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 3 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = r.json();
    assert_eq!(d["state"], "approved");
    assert_eq!(d["reviewer"], "bob");
    assert_eq!(d["version"], 3);
    assert_eq!(d["can_review"], false);

    // The copy is locked until the commit, or until Alice withdraws.
    let r = save(&w, &w.alice, copy, 3, MAP).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    let r = w
        .alice
        .post(&w.app, &format!("{uri}/withdraw"), json!({}))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["state"], "withdrawn");
    let c = w
        .alice
        .get(&w.app, &format!("/api/v1/copies/{copy}"))
        .await
        .json();
    assert_eq!(c["state"], "open");
    assert!(c["request"].is_null());
    // Closed requests are listed apart.
    let open = w.alice.get(&w.app, "/api/v1/requests").await.json();
    assert_eq!(open, json!([]));
    let closed = w
        .alice
        .get(&w.app, "/api/v1/requests?state=closed")
        .await
        .json();
    assert_eq!(closed[0]["id"], id);
    // The withdrawn request still shows what it proposed after a discard.
    let r = w
        .alice
        .send(
            &w.app,
            "DELETE",
            &format!("/api/v1/copies/{copy}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    let new = w.alice.get(&w.app, &format!("{uri}/content")).await;
    assert_eq!(new.body, MAP.replace("grass", "marble"));
}

#[tokio::test]
async fn changes_are_asked_for_and_resubmitted() {
    let w = setup().await;
    make_reviewer(&w).await;
    let copy = changed_copy(&w).await;
    let id = submit(&w, copy).await["id"].as_i64().unwrap();

    // Asking for changes needs a reason.
    let r = review(&w, &w.bob, id, json!({ "action": "request_changes" })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = review(
        &w,
        &w.bob,
        id,
        json!({ "action": "request_changes", "body": "Use marble" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["state"], "changes_requested");
    // Not approved meanwhile.
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.status, StatusCode::CONFLICT);

    let r = save(&w, &w.alice, copy, 2, &MAP.replace("grass", "marble")).await;
    assert_eq!(r.status, StatusCode::CREATED);
    let r = w
        .alice
        .post(
            &w.app,
            &format!("/api/v1/requests/{id}/resubmit"),
            json!({ "body": "Done" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = r.json();
    assert_eq!(d["state"], "submitted");
    assert_eq!(d["version"], 3);
    let kinds: Vec<&str> = d["comments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["submit", "request_changes", "resubmit"]);

    let r = review(&w, &w.bob, id, json!({ "action": "reject", "body": "No" })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["state"], "rejected");
    // The copy stays, open, for its owner.
    let c = w
        .alice
        .get(&w.app, &format!("/api/v1/copies/{copy}"))
        .await
        .json();
    assert_eq!(c["state"], "open");
    // A new request can be opened for it.
    submit(&w, copy).await;
}

#[tokio::test]
async fn errors_and_newer_commits_block_approval() {
    let w = setup().await;
    make_reviewer(&w).await;
    let copy = changed_copy(&w).await;
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    let uri = format!("/api/v1/requests/{id}");

    // A version that does not parse.
    let r = save(&w, &w.alice, copy, 2, "arch map\nwidth 2\n").await;
    assert_eq!(r.status, StatusCode::CREATED);
    let d = w.bob.get(&w.app, &uri).await.json();
    assert!(
        d["problems"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["level"] == "error"),
        "{d}"
    );
    assert_eq!(d["blockers"].as_array().unwrap().len(), 1, "{d}");
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 3 })).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);

    // Fixed; then the file changes in git.
    let r = save(&w, &w.alice, copy, 3, &MAP.replace("grass", "stone")).await;
    assert_eq!(r.status, StatusCode::CREATED);
    commit_file(
        &w.repo(),
        "test/small",
        &MAP.replace("name Test", "name Renamed"),
        "Rename",
    );
    let d = w.bob.get(&w.app, &uri).await.json();
    assert_eq!(d["stale"], true);
    assert_eq!(d["newer_commits"][0]["subject"], "Rename");
    assert_eq!(d["origin"]["last_change"]["subject"], "Add map");
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 4 })).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);

    // The author brings the change in: now it can be approved.
    let r = w
        .alice
        .post(&w.app, &format!("/api/v1/copies/{copy}/rebase"), json!({}))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = w.bob.get(&w.app, &uri).await.json();
    assert_eq!(d["stale"], false);
    assert_eq!(d["blockers"], json!([]));
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 5 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
}
