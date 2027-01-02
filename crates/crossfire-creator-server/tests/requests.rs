//! Review requests: submit, see, comment, approve, ask for changes,
//! reject and withdraw, what blocks an approval, and the commit an
//! approval makes (and its push).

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
    alice_id: i64,
    bob: Session,
    bob_id: i64,
    store: crossfire_creator_server::store::Store,
}

impl World {
    fn repo(&self) -> std::path::PathBuf {
        self.dir.path().join("maps")
    }

    /// The bare repository the clone pushes to, with `push`.
    fn remote(&self) -> std::path::PathBuf {
        self.dir.path().join("remote.git")
    }
}

async fn setup() -> World {
    setup_with(false).await
}

/// With `push`: the clone has a bare `origin` it pushes to.
async fn setup_with(push: bool) -> World {
    setup_full(push, "").await
}

/// With `extra` added to the repository's config (`arches = true`), and
/// `tail` to the end of the config (scan sources).
async fn setup_full(push: bool, extra: &str) -> World {
    let dir = tempfile::tempdir().unwrap();
    let maps = dir.path().join("maps");
    std::fs::create_dir(&maps).unwrap();
    git(&maps, &["init", "-q"]);
    commit_file(&maps, "test/small", MAP, "Add map");
    if push {
        let remote = dir.path().join("remote.git");
        let (m, r) = (maps.to_str().unwrap(), remote.to_str().unwrap());
        git(dir.path(), &["clone", "-q", "--bare", m, r]);
        git(&maps, &["remote", "add", "origin", r]);
        git(&maps, &["fetch", "-q", "origin"]);
        let branch = git(&maps, &["rev-parse", "--abbrev-ref", "HEAD"]);
        git(
            &maps,
            &[
                "branch",
                "-q",
                "--set-upstream-to",
                &format!("origin/{branch}"),
            ],
        );
    }
    let data = dir.path().join("data");
    let repos = format!(
        "[git]\nname = \"Crossfire Creator\"\nemail = \"creator@example.invalid\"\n\
         [[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\npush = {push}\n{extra}",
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
    let (alice_id, alice) = invite(&app, &admin, "alice").await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    World {
        dir,
        app,
        admin,
        alice,
        alice_id,
        bob,
        bob_id,
        store,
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
    assert_eq!(d["files"][0]["version"], 2);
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
    assert_eq!(d["files"][0]["stale"], false);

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

    // One on an object of a tile: named by its arch.
    let r = w
        .bob
        .post(
            &w.app,
            &format!("{uri}/comments"),
            json!({ "body": "Polished?", "x": 0, "y": 0, "object": 0 }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let oid = r.json()["id"].as_i64().unwrap();
    let d = w.bob.get(&w.app, &uri).await.json();
    let c = d["comments"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == oid)
        .unwrap();
    assert_eq!(
        (&c["object"], &c["arch"]),
        (&json!(0), &json!("stone")),
        "{c}"
    );
    for wrong in [
        json!({ "body": "?", "x": 1, "y": 0, "object": 0 }),
        json!({ "body": "?", "x": 0, "y": 0, "object": 1 }),
        json!({ "body": "?", "object": 0 }),
    ] {
        let r = w
            .bob
            .post(&w.app, &format!("{uri}/comments"), wrong.clone())
            .await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{wrong}: {}", r.body);
    }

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
    sqlx::query(
        "UPDATE user SET git_name = 'Alice A', git_email = 'alice@example.invalid' WHERE id = ?",
    )
    .bind(w.alice_id)
    .execute(&w.store.pool)
    .await
    .unwrap();
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 3 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = r.json();

    // Approved, and committed at once.
    assert_eq!(d["state"], "committed", "{d}");
    assert_eq!(d["reviewer"], "bob");
    assert_eq!(d["files"][0]["version"], 3);
    assert_eq!(d["can_review"], false);
    assert!(d["files"][0]["copy_id"].is_null());
    let repo = w.repo();
    let head = git(&repo, &["rev-parse", "HEAD"]);
    assert_eq!(d["files"][0]["commit_hash"], head);
    let kinds: Vec<&str> = d["comments"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["kind"] != "comment")
        .map(|c| c["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["submit", "approve", "commit"]);
    assert_eq!(
        std::fs::read_to_string(repo.join("test/small")).unwrap(),
        MAP.replace("grass", "marble")
    );
    let message = git(&repo, &["log", "-1", "--format=%an <%ae>%n%B"]);
    assert!(
        message.starts_with(
            "Crossfire Creator <creator@example.invalid>\nChange maps/test/small\n\nStone floor\n"
        ),
        "{message}"
    );
    assert!(
        message.contains(&format!("Review: http://127.0.0.1:8080/#request={id}")),
        "{message}"
    );
    assert!(
        message.contains("Co-authored-by: Alice A <alice@example.invalid>"),
        "{message}"
    );
    assert!(message.ends_with("Reviewed-by: bob"), "{message}");
    // Only the file was committed.
    assert_eq!(
        git(&repo, &["show", "--name-only", "--format=", "HEAD"]),
        "test/small"
    );
    // The copy is gone; the request still shows what it committed.
    let r = w.alice.get(&w.app, &format!("/api/v1/copies/{copy}")).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let new = w.alice.get(&w.app, &format!("{uri}/content")).await;
    assert_eq!(new.body, MAP.replace("grass", "marble"));
    // Closed requests are listed apart.
    let open = w.alice.get(&w.app, "/api/v1/requests").await.json();
    assert_eq!(open, json!([]));
    let closed = w
        .alice
        .get(&w.app, "/api/v1/requests?state=closed")
        .await
        .json();
    assert_eq!(closed[0]["id"], id);
    // A new copy of the file starts from the commit.
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/test/small" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(r.json()["origin_commit"], head);
}

#[tokio::test]
async fn a_failed_commit_keeps_the_request_approved() {
    let w = setup().await;
    make_reviewer(&w).await;
    let copy = changed_copy(&w).await;
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    let uri = format!("/api/v1/requests/{id}");
    // Someone edited the file in the clone without committing.
    let file = w.repo().join("test/small");
    std::fs::write(&file, "local edit\n").unwrap();
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = r.json();
    assert_eq!(d["state"], "approved");
    assert_eq!(d["can_commit"], true);
    let last = d["comments"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["kind"], "commit_failed");
    assert!(
        last["body"].as_str().unwrap().contains("not committed"),
        "{last}"
    );
    // Nothing of it in git, and the edit is left alone.
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "local edit\n");
    assert_eq!(git(&w.repo(), &["rev-list", "--count", "HEAD"]), "1");

    // The copy is locked meanwhile; the author cannot commit it.
    let r = save(&w, &w.alice, copy, 2, MAP).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    let r = w
        .alice
        .post(&w.app, &format!("{uri}/commit"), json!({}))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    // Cleaned up: the reviewer tries again.
    git(&w.repo(), &["checkout", "--", "test/small"]);
    let r = w
        .bob
        .post(&w.app, &format!("{uri}/commit"), json!({}))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["state"], "committed");
    assert_eq!(git(&w.repo(), &["rev-list", "--count", "HEAD"]), "2");
}

#[tokio::test]
async fn an_approved_request_can_be_withdrawn_before_its_commit() {
    let w = setup().await;
    make_reviewer(&w).await;
    let copy = changed_copy(&w).await;
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    let uri = format!("/api/v1/requests/{id}");
    std::fs::write(w.repo().join("test/small"), "local edit\n").unwrap();
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.json()["state"], "approved");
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
    assert_eq!(new.body, MAP.replace("grass", "stone"));
}

#[tokio::test]
async fn commits_are_pushed_and_rebased_when_the_remote_moved() {
    let w = setup_with(true).await;
    make_reviewer(&w).await;
    let copy = changed_copy(&w).await;
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    // Someone pushes another file meanwhile.
    let other = w.dir.path().join("other");
    git(
        w.dir.path(),
        &[
            "clone",
            "-q",
            w.remote().to_str().unwrap(),
            other.to_str().unwrap(),
        ],
    );
    commit_file(&other, "test/other", "x\n", "Other file");
    git(&other, &["push", "-q", "origin", "HEAD"]);

    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = r.json();
    assert_eq!(d["state"], "committed", "{d}");
    let pushed = git(&w.remote(), &["rev-parse", "HEAD"]);
    assert_eq!(d["files"][0]["commit_hash"], pushed);
    // On top of the other commit.
    assert_eq!(
        git(&w.remote(), &["log", "--format=%s", "-2"]),
        "Change maps/test/small\nOther file"
    );
    assert_eq!(git(&w.repo(), &["rev-parse", "HEAD"]), pushed);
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
    assert_eq!(d["files"][0]["version"], 3);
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
        d["files"][0]["problems"]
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
    assert_eq!(d["files"][0]["stale"], true);
    assert_eq!(d["files"][0]["newer_commits"][0]["subject"], "Rename");
    assert_eq!(d["files"][0]["origin"]["last_change"]["subject"], "Add map");
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 4 })).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);

    // The reviewer sees what changed in git beside what the request
    // changes: the header there, the floor here.
    let git = w.bob.get(&w.app, &format!("{uri}/diff?of=git")).await;
    assert_eq!(git.status, StatusCode::OK, "{}", git.body);
    let git = git.json();
    let header = &git["changes"]["structure"]["header"];
    assert_eq!(header[0]["key"], "name", "{git}");
    assert_eq!(git["changes"]["structure"]["tiles"], json!([]), "{git}");
    let mine = w.bob.get(&w.app, &format!("{uri}/diff")).await.json();
    assert_ne!(mine["changes"]["structure"]["tiles"], json!([]), "{mine}");
    let now = w.bob.get(&w.app, &format!("{uri}/content?side=git")).await;
    assert!(now.body.contains("name Renamed"), "{}", now.body);
    let map = w.bob.get(&w.app, &format!("{uri}/map?side=git")).await;
    assert_eq!(map.status, StatusCode::OK, "{}", map.body);
    let r = w.bob.get(&w.app, &format!("{uri}/diff?of=other")).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);

    // The author brings the change in: now it can be approved.
    let r = w
        .alice
        .post(&w.app, &format!("/api/v1/copies/{copy}/rebase"), json!({}))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = w.bob.get(&w.app, &uri).await.json();
    assert_eq!(d["files"][0]["stale"], false);
    assert_eq!(d["blockers"], json!([]));
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 5 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
}

#[tokio::test]
async fn a_file_changed_in_git_before_the_commit_goes_back_to_the_author() {
    let w = setup().await;
    make_reviewer(&w).await;
    let copy = changed_copy(&w).await;
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    let uri = format!("/api/v1/requests/{id}");
    let file = w.repo().join("test/small");
    std::fs::write(&file, "local edit\n").unwrap();
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.json()["state"], "approved");
    // The local edit is committed by hand: the file changed in git.
    git(&w.repo(), &["commit", "-q", "-am", "By hand"]);
    let r = w
        .bob
        .post(&w.app, &format!("{uri}/commit"), json!({}))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = r.json();
    assert_eq!(d["state"], "changes_requested");
    assert_eq!(d["files"][0]["stale"], true);
    let last = d["comments"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["kind"], "commit_failed");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "local edit\n");
    // The copy is open again, to bring the change in.
    let c = w
        .alice
        .get(&w.app, &format!("/api/v1/copies/{copy}"))
        .await
        .json();
    assert_eq!(c["state"], "open");
}

#[tokio::test]
async fn the_impact_check_lists_uses_and_gates_breaks() {
    const ARCS: &str = "Object sword\nface sword.111\ndam 4\nend\n\
Object dagger\nface dagger.111\nend\n\
Object axe\nface axe.111\nend\n";
    const ARMOURY: &str = "arch map\nname Armoury\nwidth 4\nheight 2\nend\n\
arch dagger\nx 1\ny 1\nend\n\
arch chest\nx 3\ny 0\nrandomitems w\narch sword\nend\nend\n";
    let w = setup().await;
    make_reviewer(&w).await;
    commit_file(&w.repo(), "arch/weapons.arc", ARCS, "Weapons");
    commit_file(&w.repo(), "test/armoury", ARMOURY, "Armoury");
    commit_file(
        &w.repo(),
        "treasure/weapons.trs",
        "treasure w\narch axe\nend\n",
        "Loot",
    );

    // Alice drops the dagger and sharpens the sword; the axe stays.
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/arch/weapons.arc" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let copy = r.json()["id"].as_i64().unwrap();
    let new = ARCS
        .replace("Object dagger\nface dagger.111\nend\n", "")
        .replace("dam 4", "dam 6");
    let r = save(&w, &w.alice, copy, 1, &new).await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = submit(&w, copy).await["id"].as_i64().unwrap();

    let r = w
        .bob
        .get(&w.app, &format!("/api/v1/requests/{id}/impact"))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let i = r.json();
    assert_eq!(
        i["affected"],
        json!([
            { "kind": "arch", "name": "dagger", "removed": true },
            { "kind": "arch", "name": "sword", "removed": false, "attributes": ["dam"] },
        ])
    );
    assert_eq!(
        i["rows"],
        json!([{
            "file": "maps/test/armoury",
            "breaks": true,
            "names": ["dagger", "sword"],
            "count": 2,
            "tiles": [[1, 1], [3, 0]],
        }])
    );
    assert_eq!(i["breaking"], 1);
    assert!(i.get("next").is_none(), "{i}");

    // Not approved without a reason, then with one, which the commit says.
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);
    assert!(r.body.contains("1 file still uses"), "{}", r.body);
    let r = review(
        &w,
        &w.bob,
        id,
        json!({ "action": "approve", "version": 2, "breaks_reason": "The armoury is next." }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["state"], "committed");
    let message = git(&w.repo(), &["log", "-1", "--format=%B"]);
    assert!(
        message.contains("It removes arches that other files still use: The armoury is next."),
        "{message}"
    );

    // A treasure list removed: the chest that uses it breaks.
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/treasure/weapons.trs" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let copy = r.json()["id"].as_i64().unwrap();
    let r = save(&w, &w.alice, copy, 1, "treasure arms\narch axe\nend\n").await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    let r = w
        .bob
        .get(&w.app, &format!("/api/v1/requests/{id}/impact"))
        .await;
    let i = r.json();
    assert_eq!(
        i["affected"],
        json!([{ "kind": "treasure", "name": "w", "removed": true }])
    );
    assert_eq!(i["rows"][0]["file"], "maps/test/armoury");
    assert_eq!(i["rows"][0]["names"], json!(["w (treasure list)"]));
    assert_eq!(i["rows"][0]["tiles"], json!([[3, 0]]));
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);
    assert!(
        r.body
            .contains("It removes treasure lists that 1 file still uses"),
        "{}",
        r.body
    );
}

#[tokio::test]
async fn administrators_see_failed_commits_and_pushes() {
    let w = setup_with(true).await;
    make_reviewer(&w).await;
    let problems = || async {
        let r = w.admin.get(&w.app, "/api/v1/admin/problems").await;
        assert_eq!(r.status, StatusCode::OK, "{}", r.body);
        r.json()
    };
    assert_eq!(problems().await["count"], 0);
    // Only for administrators.
    let r = w.bob.get(&w.app, "/api/v1/admin/problems").await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    // The remote refuses pushes: the commit is made, not pushed.
    let hook = w.remote().join("hooks/pre-receive");
    std::fs::write(&hook, "#!/bin/sh\necho refused >&2\nexit 1\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let copy = changed_copy(&w).await;
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["state"], "committed");
    let p = problems().await;
    assert_eq!(
        p["repositories"],
        json!([{ "name": "crossfire-maps", "unpushed": 1 }])
    );
    let r = w
        .admin
        .post(
            &w.app,
            "/api/v1/repositories/crossfire-maps/push",
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::BAD_GATEWAY, "{}", r.body);
    assert!(r.body.contains("refused"), "{}", r.body);

    // Let through: pushed, and nothing left.
    std::fs::remove_file(&hook).unwrap();
    let r = w
        .bob
        .post(
            &w.app,
            "/api/v1/repositories/crossfire-maps/push",
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = w
        .admin
        .post(
            &w.app,
            "/api/v1/repositories/crossfire-maps/push",
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["count"], 0);

    // A commit that fails: the request is listed with why.
    let copy = {
        let r = w
            .alice
            .post(
                &w.app,
                "/api/v1/copies",
                json!({ "path": "maps/test/small" }),
            )
            .await;
        assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
        let c = r.json()["id"].as_i64().unwrap();
        let r = save(&w, &w.alice, c, 1, &MAP.replace("grass", "dirt")).await;
        assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
        c
    };
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    std::fs::write(w.repo().join("test/small"), "local edit\n").unwrap();
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.json()["state"], "approved", "{}", r.body);
    let p = problems().await;
    assert_eq!(p["count"], 1);
    assert_eq!(p["requests"][0]["id"], id);
    assert!(
        p["requests"][0]["reason"]
            .as_str()
            .unwrap()
            .contains("not committed"),
        "{p}"
    );
}

#[tokio::test]
async fn the_impact_check_follows_faces_into_maps_keeps_its_scan_and_reads_sources() {
    let dir = tempfile::tempdir().unwrap();
    let local = dir.path().join("localdir");
    std::fs::create_dir_all(local.join("scorn")).unwrap();
    std::fs::write(
        local.join("scorn/inn"),
        "arch map\nregion scorn\nend\narch titan\nx 2\ny 1\nend\n",
    )
    .unwrap();
    let extra = format!(
        "arches = true\n[[scan_source]]\nname = \"localdir\"\npath = {:?}\n",
        local.display().to_string()
    );
    let w = setup_full(false, &extra).await;
    make_reviewer(&w).await;
    commit_file(
        &w.repo(),
        "arch/titan.arc",
        "Object titan\nface titan.111\nend\n",
        "Titan",
    );
    commit_file(
        &w.repo(),
        "arch/titan.face",
        "face titan.111\nmagicmap red\nend\n",
        "Titan face",
    );
    commit_file(
        &w.repo(),
        "test/hall",
        "arch map\nend\narch titan\nx 1\ny 0\nend\n",
        "Hall",
    );

    // The face goes: the titan arch breaks, and so do the maps with titans.
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/arch/titan.face" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let copy = r.json()["id"].as_i64().unwrap();
    let r = save(&w, &w.alice, copy, 1, "# Gone\n").await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    let uri = format!("/api/v1/requests/{id}/impact");
    let r = w.bob.get(&w.app, &uri).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let i = r.json();
    assert_eq!(
        i["affected"],
        json!([
            { "kind": "face", "name": "titan.111", "removed": true },
            {
                "kind": "arch", "name": "titan", "removed": false,
                "via": { "kind": "face", "name": "titan.111", "removed": true },
            },
        ])
    );
    let files: Vec<&str> = i["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["file"].as_str().unwrap())
        .collect();
    assert_eq!(
        files,
        vec![
            "maps/arch/titan.arc",
            "maps/test/hall",
            "localdir/scorn/inn"
        ]
    );
    assert!(
        i["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["breaks"] == true)
    );
    assert_eq!(i["rows"][2]["external"], true);
    assert_eq!(i["rows"][2]["region"], "scorn");
    assert_eq!(i["breaking"], 3);

    // Kept: asked again, the same scan comes back without scanning.
    let stamp = |w: &World| {
        let pool = w.store.pool.clone();
        async move {
            sqlx::query_scalar::<_, String>("SELECT scan FROM impact_scan WHERE request_id = ?")
                .bind(id)
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    let before = stamp(&w).await;
    // A page that has rows of this scan gets only those after them; one
    // that names another scan gets them all.
    let scan = i["id"].as_str().unwrap().to_string();
    assert!(!scan.is_empty());
    let r = w
        .bob
        .get(&w.app, &format!("{uri}?more=true&scan={scan}&known=2"))
        .await;
    assert_eq!(r.json()["from"], 2, "{}", r.body);
    assert_eq!(r.json()["rows"].as_array().unwrap().len(), 1);
    assert_eq!(r.json()["rows"][0]["file"], "localdir/scorn/inn");
    let r = w
        .bob
        .get(&w.app, &format!("{uri}?more=true&scan=other&known=2"))
        .await;
    assert_eq!(r.json()["from"], 0);
    assert_eq!(r.json()["rows"].as_array().unwrap().len(), 3);
    std::fs::remove_file(local.join("scorn/inn")).unwrap();
    let r = w.bob.get(&w.app, &uri).await;
    assert_eq!(r.json()["rows"].as_array().unwrap().len(), 3);
    assert_eq!(stamp(&w).await, before);
    // Started over, it finds what is there now.
    let r = w.bob.get(&w.app, &format!("{uri}?restart=true")).await;
    assert_eq!(r.json()["rows"].as_array().unwrap().len(), 2, "{}", r.body);
    // A commit moves the head: the scan starts over by itself.
    commit_file(
        &w.repo(),
        "test/hall2",
        "arch map\nend\narch titan\nend\n",
        "Hall 2",
    );
    let r = w.bob.get(&w.app, &uri).await;
    assert_eq!(r.json()["rows"].as_array().unwrap().len(), 3, "{}", r.body);
}

#[tokio::test]
async fn a_request_of_several_files_is_committed_per_repository() {
    // A second repository, for the arches.
    let arch_dir = tempfile::tempdir().unwrap();
    let arch = arch_dir.path().join("arch");
    std::fs::create_dir(&arch).unwrap();
    git(&arch, &["init", "-q"]);
    commit_file(
        &arch,
        "ground/grass.arc",
        "Object grass\nface grass.111\nend\n",
        "Grass",
    );
    let extra = format!(
        "[[repository]]\nname = \"crossfire-arch\"\npath = {:?}\nmount = \"arch\"\n",
        arch.display().to_string()
    );
    let w = setup_full(false, &extra).await;
    make_reviewer(&w).await;
    let r = w
        .admin
        .post(
            &w.app,
            "/api/v1/grants",
            json!({ "user_id": w.bob_id, "pattern": "arch/**", "permissions": ["read", "review"] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);

    // Alice renames the grass arch, and fixes the map that uses it.
    let new_copy = |path: &'static str| {
        let w = &w;
        async move {
            let r = w
                .alice
                .post(&w.app, "/api/v1/copies", json!({ "path": path }))
                .await;
            assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
            r.json()["id"].as_i64().unwrap()
        }
    };
    let arc = new_copy("arch/ground/grass.arc").await;
    let r = save(&w, &w.alice, arc, 1, "Object turf\nface grass.111\nend\n").await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let map = new_copy("maps/test/small").await;
    let r = save(&w, &w.alice, map, 1, &MAP.replace("grass", "turf")).await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);

    // With only the arch, the map breaks.
    let r = w
        .alice
        .post(&w.app, "/api/v1/requests", json!({ "copy_ids": [arc] }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["id"].as_i64().unwrap();
    assert_eq!(r.json()["title"], "Change arch/ground/grass.arc");
    let r = review(
        &w,
        &w.bob,
        id,
        json!({ "action": "approve", "versions": [2] }),
    )
    .await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);
    assert!(
        r.body.contains("It removes arches that 1 file still uses"),
        "{}",
        r.body
    );

    // Adding the map fixes that; the copy knows its request.
    let files = format!("/api/v1/requests/{id}/files");
    let r = w
        .alice
        .post(&w.app, &files, json!({ "copy_id": map }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let d = r.json();
    assert_eq!(d["files"].as_array().unwrap().len(), 2);
    assert_eq!(d["files"][1]["path"], "maps/test/small");
    assert_eq!(d["files"][1]["position"], 1);
    let r = w.alice.get(&w.app, &format!("/api/v1/copies/{map}")).await;
    assert_eq!(r.json()["request"]["id"], id);
    // Only the author adds files, and a copy goes in one request.
    let r = w.bob.post(&w.app, &files, json!({ "copy_id": map })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    let r = w
        .alice
        .post(&w.app, "/api/v1/requests", json!({ "copy_ids": [map] }))
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    assert_eq!(r.json()["request_id"], id);

    // Each file has its diff; the impact check sees both as proposed.
    let r = w
        .bob
        .get(&w.app, &format!("/api/v1/requests/{id}/diff?file=1"))
        .await;
    assert_eq!(r.json()["path"], "maps/test/small", "{}", r.body);
    let r = w
        .bob
        .get(&w.app, &format!("/api/v1/requests/{id}/impact"))
        .await;
    assert_eq!(r.json()["breaking"], 0, "{}", r.body);
    assert_eq!(r.json()["affected"][0]["name"], "grass");

    // A comment on a tile says which file.
    let comments = format!("/api/v1/requests/{id}/comments");
    let r = w
        .bob
        .post(&w.app, &comments, json!({ "body": "Nice", "x": 1, "y": 0 }))
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
    let r = w
        .bob
        .post(
            &w.app,
            &comments,
            json!({ "body": "Nice", "x": 1, "y": 0, "path": "maps/test/small" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);

    // The approval names both versions.
    let r = review(
        &w,
        &w.bob,
        id,
        json!({ "action": "approve", "versions": [2] }),
    )
    .await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    let r = review(
        &w,
        &w.bob,
        id,
        json!({ "action": "approve", "versions": [2, 2] }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = r.json();
    assert_eq!(d["state"], "committed", "{}", r.body);
    let arch_head = git(&arch, &["rev-parse", "HEAD"]);
    let maps_head = git(&w.repo(), &["rev-parse", "HEAD"]);
    assert_eq!(d["files"][0]["commit_hash"], arch_head);
    assert_eq!(d["files"][1]["commit_hash"], maps_head);
    assert!(d["files"][0]["copy_id"].is_null());
    let message = git(&arch, &["log", "-1", "--format=%B"]);
    assert!(
        message.contains("Changes arch/ground/grass.arc.\n"),
        "{message}"
    );
    assert!(
        message.contains("With maps/test/small, in another repository."),
        "{message}"
    );
    assert_eq!(
        std::fs::read_to_string(w.repo().join("test/small")).unwrap(),
        MAP.replace("grass", "turf")
    );
    // The copies are gone.
    let r = w.alice.get(&w.app, &format!("/api/v1/copies/{arc}")).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn files_are_taken_out_of_a_request_until_it_is_approved() {
    let w = setup().await;
    make_reviewer(&w).await;
    let copy = changed_copy(&w).await;
    let d = submit(&w, copy).await;
    let id = d["id"].as_i64().unwrap();
    // The last file stays: withdraw the request instead.
    let r = w
        .alice
        .send(
            &w.app,
            "DELETE",
            &format!("/api/v1/requests/{id}/files/0"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);

    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/test/new", "new": true, "content": MAP }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let other = r.json()["id"].as_i64().unwrap();
    let r = w
        .alice
        .post(
            &w.app,
            &format!("/api/v1/requests/{id}/files"),
            json!({ "copy_id": other }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    // The first goes; the request is listed by the other now.
    let r = w
        .alice
        .send(
            &w.app,
            "DELETE",
            &format!("/api/v1/requests/{id}/files/0"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["path"], "maps/test/new");
    assert_eq!(r.json()["files"].as_array().unwrap().len(), 1);
    let r = w.alice.get(&w.app, &format!("/api/v1/copies/{copy}")).await;
    assert!(r.json()["request"].is_null(), "{}", r.body);
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 1 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["state"], "committed", "{}", r.body);
    // Not once approved.
    let r = w
        .alice
        .post(
            &w.app,
            &format!("/api/v1/requests/{id}/files"),
            json!({ "copy_id": copy }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
}

/// Anything a fake SMTP server speaks over: TCP, or TLS over it.
trait Wire: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send {}
impl<T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send> Wire for T {}

/// How a fake SMTP server speaks.
#[derive(Clone, Copy, PartialEq)]
enum Smtp {
    Plain,
    /// Offers STARTTLS.
    StartTls,
    /// TLS from the start.
    Tls,
}

/// A fake SMTP server on a local port: it takes every message, and hands
/// the channel each one's text, and `AUTH …` for each sign-in. With TLS, it
/// presents `tests/fixtures/smtp-bridge.pem`, self-signed like Proton Mail
/// Bridge's.
async fn fake_smtp(how: Smtp) -> (u16, tokio::sync::mpsc::UnboundedReceiver<String>) {
    use std::sync::Arc;
    use tokio_rustls::rustls::{
        self,
        pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject},
    };
    let fixtures = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");
    let cert = CertificateDer::from_pem_file(format!("{fixtures}/smtp-bridge.pem")).unwrap();
    let key = PrivateKeyDer::from_pem_file(format!("{fixtures}/smtp-bridge.key")).unwrap();
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_no_client_auth()
    .with_single_cert(vec![cert], key)
    .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    tokio::spawn(async move {
        loop {
            let Ok((socket, _)) = listener.accept().await else {
                return;
            };
            let (tx, acceptor) = (tx.clone(), acceptor.clone());
            tokio::spawn(async move {
                let wire: Box<dyn Wire> = if how == Smtp::Tls {
                    match acceptor.accept(socket).await {
                        Ok(s) => Box::new(s),
                        Err(_) => return,
                    }
                } else {
                    Box::new(socket)
                };
                let Some(plain) = converse(wire, how != Smtp::StartTls, true, &tx).await else {
                    return;
                };
                // STARTTLS: the same, over TLS.
                if let Ok(s) = acceptor.accept(plain).await {
                    converse(Box::new(s), true, false, &tx).await;
                }
            });
        }
    });
    (port, rx)
}

/// Speaks SMTP until QUIT, or until STARTTLS, when it hands back the
/// connection to go on over TLS. Without `secure`, it offers STARTTLS (if
/// `greet`, after its greeting) and no AUTH.
async fn converse(
    wire: Box<dyn Wire>,
    secure: bool,
    greet: bool,
    tx: &tokio::sync::mpsc::UnboundedSender<String>,
) -> Option<Box<dyn Wire>> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let mut wire = BufReader::new(wire);
    if greet {
        wire.get_mut().write_all(b"220 fake ESMTP\r\n").await.ok()?;
    }
    let mut data: Option<String> = None;
    let mut line = String::new();
    loop {
        line.clear();
        if wire.read_line(&mut line).await.ok()? == 0 {
            return None;
        }
        let line = line.trim_end_matches(['\r', '\n']);
        if let Some(d) = &mut data {
            if line == "." {
                tx.send(std::mem::take(d)).unwrap();
                data = None;
                wire.get_mut().write_all(b"250 queued\r\n").await.ok()?;
            } else {
                d.push_str(line);
                d.push('\n');
            }
            continue;
        }
        let verb = line.split(' ').next().unwrap_or("").to_ascii_uppercase();
        let reply: &[u8] = match verb.as_str() {
            "EHLO" | "HELO" if secure => b"250-fake\r\n250 AUTH PLAIN LOGIN\r\n",
            "EHLO" | "HELO" => b"250-fake\r\n250 STARTTLS\r\n",
            "STARTTLS" if !secure => {
                wire.get_mut().write_all(b"220 go ahead\r\n").await.ok()?;
                return Some(wire.into_inner());
            }
            "AUTH" if secure => {
                tx.send(line.to_string()).unwrap();
                b"235 welcome\r\n"
            }
            "DATA" => {
                data = Some(String::new());
                b"354 go on\r\n"
            }
            "QUIT" => {
                let _ = wire.get_mut().write_all(b"221 bye\r\n").await;
                return None;
            }
            _ => b"250 ok\r\n",
        };
        wire.get_mut().write_all(reply).await.ok()?;
    }
}

#[tokio::test]
async fn people_are_told_of_requests_in_the_app_and_by_e_mail() {
    let w = setup().await;
    make_reviewer(&w).await;
    let notes = |s: &Session| {
        let app = w.app.clone();
        let s = Session {
            cookie: s.cookie.clone(),
            csrf: s.csrf.clone(),
        };
        async move { s.get(&app, "/api/v1/me/notifications").await.json() }
    };

    // Bob may review maps: he hears of Alice's request; she does not.
    let copy = changed_copy(&w).await;
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    let n = notes(&w.bob).await;
    assert_eq!(n["unread"], 1, "{n}");
    assert_eq!(n["notifications"][0]["kind"], "submit");
    assert_eq!(n["notifications"][0]["request_id"], id);
    assert_eq!(n["notifications"][0]["title"], "Change maps/test/small");
    assert_eq!(n["notifications"][0]["body"], "Stone floor");
    assert_eq!(notes(&w.alice).await["unread"], 0);
    // Nor does the administrator, who has no grant to review.
    assert_eq!(notes(&w.admin).await["unread"], 0);

    // His comment goes to Alice; her reply to him.
    let comments = format!("/api/v1/requests/{id}/comments");
    let r = w
        .bob
        .post(&w.app, &comments, json!({ "body": "Why stone?" }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let n = notes(&w.alice).await;
    assert_eq!(n["unread"], 1, "{n}");
    assert_eq!(n["notifications"][0]["kind"], "comment");
    assert_eq!(n["notifications"][0]["actor"], "bob");
    let r = w
        .alice
        .post(&w.app, &comments, json!({ "body": "It lasts." }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(notes(&w.bob).await["unread"], 2);

    // Opening the request marks its notifications read.
    let r = w
        .bob
        .post(
            &w.app,
            "/api/v1/me/notifications/read",
            json!({ "request_id": id }),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    assert_eq!(notes(&w.bob).await["unread"], 0);

    // The approval and the commit go to Alice.
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let n = notes(&w.alice).await;
    let kinds: Vec<&str> = n["notifications"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["commit", "approve", "comment"], "{n}");

    // E-mail: only to an address an administrator set, and only for what
    // is still unread.
    let r = w
        .alice
        .get(&w.app, "/api/v1/me/notifications/settings")
        .await;
    assert_eq!(
        r.json(),
        json!({ "email": true, "address": null, "address_trusted": false, "mail": false })
    );
    let (port, mut inbox) = fake_smtp(Smtp::Plain).await;
    let mail: crossfire_creator_server::config::MailConfig = toml::from_str(&format!(
        "host = \"127.0.0.1\"\nport = {port}\nsecurity = \"none\"\nfrom = \"Crossfire Creator <creator@example.org>\"\ndelay = 0\n"
    ))
    .unwrap();
    let send = || {
        crossfire_creator_server::notify::send_pending(
            &w.store.pool,
            &mail,
            "https://crossfire-creator.test",
        )
    };
    // No trusted address: passed over, and not sent later.
    assert_eq!(send().await.unwrap(), 0);
    sqlx::query(
        "UPDATE user SET git_email = 'alice@example.org', git_email_trusted = 1 WHERE id = ?",
    )
    .bind(w.alice_id)
    .execute(&w.store.pool)
    .await
    .unwrap();
    assert_eq!(send().await.unwrap(), 0);

    // A new comment is e-mailed once.
    let r = w
        .bob
        .post(&w.app, &comments, json!({ "body": "Thanks!" }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(send().await.unwrap(), 1);
    // The body is quoted-printable: `=` is `=3D`, and long lines break.
    let message = inbox
        .recv()
        .await
        .unwrap()
        .replace("=\n", "")
        .replace("=3D", "=");
    assert!(
        message.contains("To: alice <alice@example.org>"),
        "{message}"
    );
    assert!(
        message.contains("Subject: CF Creator: bob commented on"),
        "{message}"
    );
    assert!(
        message.contains(&format!("https://crossfire-creator.test/#request={id}")),
        "{message}"
    );
    assert!(message.contains("> Thanks!"), "{message}");
    assert_eq!(send().await.unwrap(), 0);

    // Turned off, nothing goes.
    let r = w
        .alice
        .send(
            &w.app,
            "PUT",
            "/api/v1/me/notifications/settings",
            json!({ "email": false }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["address_trusted"], true);
    let r = w
        .bob
        .post(&w.app, &comments, json!({ "body": "Again" }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(send().await.unwrap(), 0);
}

#[tokio::test]
async fn administrators_announce_things_to_every_user() {
    let w = setup().await;
    let notes = |s: &Session| {
        let app = w.app.clone();
        let s = Session {
            cookie: s.cookie.clone(),
            csrf: s.csrf.clone(),
        };
        async move { s.get(&app, "/api/v1/me/notifications").await.json() }
    };
    let url = "/api/v1/notifications";
    sqlx::query(
        "UPDATE user SET git_email = name || '@example.org', git_email_trusted = 1 WHERE id != 1",
    )
    .execute(&w.store.pool)
    .await
    .unwrap();
    let (port, mut inbox) = fake_smtp(Smtp::Plain).await;
    let mail: crossfire_creator_server::config::MailConfig = toml::from_str(&format!(
        "host = \"127.0.0.1\"\nport = {port}\nsecurity = \"none\"\nfrom = \"Crossfire Creator <creator@example.org>\"\ndelay = 0\n"
    ))
    .unwrap();
    let send = || {
        crossfire_creator_server::notify::send_pending(
            &w.store.pool,
            &mail,
            "https://crossfire-creator.test",
        )
    };

    // Only administrators, and only with something to say.
    let r = w.bob.post(&w.app, url, json!({ "message": "Hi" })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    for bad in [" \n ".to_string(), "x".repeat(2001), "a\u{7}b".into()] {
        let r = w.admin.post(&w.app, url, json!({ "message": bad })).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
    }
    assert_eq!(notes(&w.alice).await["unread"], 0);

    // Everyone but the one who wrote it is told, without an e-mail.
    let r = w
        .admin
        .post(
            &w.app,
            url,
            json!({ "message": "Down at noon.\nBack at one." }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(r.json(), json!({ "users": 2 }));
    assert_eq!(notes(&w.admin).await["unread"], 0);
    let n = notes(&w.alice).await;
    assert_eq!(n["unread"], 1, "{n}");
    let first = &n["notifications"][0];
    assert_eq!(first["kind"], "announcement");
    assert_eq!(first["request_id"], json!(null));
    assert_eq!(first["title"], json!(null));
    assert_eq!(first["body"], "Down at noon.\nBack at one.");
    assert_eq!(send().await.unwrap(), 0);

    // News, added as a migration does (see AGENTS.md), is not e-mailed either.
    sqlx::query(
        "INSERT INTO notification (user_id, kind, actor, body)
         SELECT id, 'news', 'CF Creator', 'Maps can be merged.' FROM user
         WHERE disabled = 0 AND EXISTS (SELECT 1 FROM event)",
    )
    .execute(&w.store.pool)
    .await
    .unwrap();
    assert_eq!(notes(&w.alice).await["unread"], 2);
    assert_eq!(send().await.unwrap(), 0);

    // Asked for, it is e-mailed too, alone, to those who have not read it.
    let r = w
        .admin
        .post(
            &w.app,
            url,
            json!({ "message": "New rules for maps.", "email": true }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let read = json!({ "all": true });
    let r = w
        .bob
        .post(&w.app, "/api/v1/me/notifications/read", read)
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    assert_eq!(send().await.unwrap(), 1);
    let message = inbox.recv().await.unwrap();
    assert!(message.contains("alice@example.org"), "{message}");
    assert!(message.contains("Subject: CF Creator: Announcement from"));
    assert!(message.contains("New rules for maps."), "{message}");
    assert!(!message.contains("Down at noon."), "{message}");
    assert!(!message.contains("#request"), "{message}");
    assert_eq!(send().await.unwrap(), 0);
}

#[tokio::test]
async fn e_mail_goes_to_a_server_with_a_pinned_self_signed_certificate() {
    let w = setup().await;
    make_reviewer(&w).await;
    sqlx::query(
        "UPDATE user SET git_email = 'bob@example.org', git_email_trusted = 1 WHERE id = ?",
    )
    .bind(w.bob_id)
    .execute(&w.store.pool)
    .await
    .unwrap();
    let copy = changed_copy(&w).await;
    let id = submit(&w, copy).await["id"].as_i64().unwrap();
    let comment = |body: &'static str| {
        let (app, alice) = (w.app.clone(), &w.alice);
        async move {
            let r = alice
                .post(
                    &app,
                    &format!("/api/v1/requests/{id}/comments"),
                    json!({ "body": body }),
                )
                .await;
            assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
        }
    };
    let fixtures = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");
    let config = |port: u16, security: &str, cert: Option<&str>| {
        let cert = cert.map_or(String::new(), |c| {
            format!("certificate = \"{fixtures}/{c}\"\n")
        });
        let text = format!(
            "[mail]\nhost = \"127.0.0.1\"\nport = {port}\nsecurity = \"{security}\"\n\
             username = \"bridge-user\"\npassword = \"bridge-password\"\n\
             from = \"Crossfire Creator <creator@example.org>\"\ndelay = 0\n{cert}"
        );
        crossfire_creator_server::config::Config::from_toml_with_env(&text, &|_| None)
            .unwrap()
            .mail
            .unwrap()
    };
    let send = |mail: crossfire_creator_server::config::MailConfig| {
        let pool = w.store.pool.clone();
        async move {
            crossfire_creator_server::notify::send_pending(
                &pool,
                &mail,
                "https://crossfire-creator.test",
            )
            .await
        }
    };

    let (port, mut inbox) = fake_smtp(Smtp::StartTls).await;
    // Failures are logged, and the notification waits for the next try.
    // The usual certificate authorities do not vouch for it; another
    // certificate pinned is refused before the password goes.
    assert_eq!(send(config(port, "starttls", None)).await.unwrap(), 0);
    assert_eq!(
        send(config(port, "starttls", Some("smtp-other.pem")))
            .await
            .unwrap(),
        0
    );
    assert!(inbox.try_recv().is_err(), "nothing may reach the server");

    // Its own: signed in, and the waiting notification goes.
    assert_eq!(
        send(config(port, "starttls", Some("smtp-bridge.pem")))
            .await
            .unwrap(),
        1
    );
    let auth = inbox.recv().await.unwrap();
    assert!(auth.starts_with("AUTH PLAIN "), "{auth}");
    let message = inbox.recv().await.unwrap();
    assert!(message.contains("To: bob <bob@example.org>"), "{message}");

    // TLS from the start works the same. (Bob takes part now, so he hears
    // of Alice's answer.)
    let r = w
        .bob
        .post(
            &w.app,
            &format!("/api/v1/requests/{id}/comments"),
            json!({ "body": "Why?" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    comment("Please look").await;
    let (port, mut inbox) = fake_smtp(Smtp::Tls).await;
    assert_eq!(
        send(config(port, "tls", Some("smtp-other.pem")))
            .await
            .unwrap(),
        0
    );
    assert!(inbox.try_recv().is_err(), "nothing may reach the server");
    assert_eq!(
        send(config(port, "tls", Some("smtp-bridge.pem")))
            .await
            .unwrap(),
        1
    );
    assert!(inbox.recv().await.unwrap().starts_with("AUTH PLAIN "));
    assert!(inbox.recv().await.unwrap().contains("Please look"));
}

#[tokio::test]
async fn files_where_review_is_optional_are_committed_directly() {
    let w = setup().await;
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/notes/readme.txt", "new": true, "content": "Hello\n" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let notes = r.json()["id"].as_i64().unwrap();
    let direct = |copy: i64, version: i64| json!({ "copy_id": copy, "title": "Notes", "direct": true, "versions": [version] });
    let copy_detail = |copy: i64| {
        let (app, alice) = (w.app.clone(), &w.alice);
        async move {
            alice
                .get(&app, &format!("/api/v1/copies/{copy}"))
                .await
                .json()
        }
    };

    // Review is required everywhere at first.
    let r = w
        .alice
        .post(&w.app, "/api/v1/requests", direct(notes, 1))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);

    // Administrators make it optional under maps/notes; others cannot.
    let optional = |pattern: &str| json!({ "pattern": pattern });
    let r = w
        .bob
        .post(&w.app, "/api/v1/review-optional", optional("maps/notes/**"))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = w
        .admin
        .post(&w.app, "/api/v1/review-optional", optional("maps/notes/**"))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let r = w
        .admin
        .post(&w.app, "/api/v1/review-optional", optional("maps/notes/**"))
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    let r = w
        .admin
        .post(&w.app, "/api/v1/review-optional", optional("maps/a**b"))
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = w.admin.get(&w.app, "/api/v1/review-optional").await;
    assert_eq!(r.json()[0]["pattern"], "maps/notes/**", "{}", r.body);

    // Still not without `commit` there.
    assert_eq!(copy_detail(notes).await["can_commit"], false);
    let r = w
        .alice
        .post(&w.app, "/api/v1/requests", direct(notes, 1))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    let r = w
        .admin
        .post(
            &w.app,
            "/api/v1/grants",
            json!({ "user_id": w.alice_id, "pattern": "maps/**", "permissions": ["commit"] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(copy_detail(notes).await["can_commit"], true);

    // Only the version looked at.
    let r = w
        .alice
        .post(&w.app, "/api/v1/requests", direct(notes, 2))
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);

    // Committed at once, with the request as the record.
    let r = w
        .alice
        .post(&w.app, "/api/v1/requests", direct(notes, 1))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let d = r.json();
    assert_eq!(d["state"], "committed", "{d}");
    assert!(
        d["comments"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["kind"] == "approve" && c["body"] == "Committed without review."),
        "{d}"
    );
    let repo = w.repo();
    assert_eq!(
        std::fs::read_to_string(repo.join("notes/readme.txt")).unwrap(),
        "Hello\n"
    );
    let message = git(&repo, &["log", "-1", "--format=%B"]);
    assert!(message.contains("Committed without review: "), "{message}");
    assert!(message.contains("Co-authored-by: alice"), "{message}");
    assert!(!message.contains("Reviewed-by"), "{message}");
    let r = w
        .alice
        .get(&w.app, &format!("/api/v1/copies/{notes}"))
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);

    // Maps always need review, wherever review is optional.
    let r = w
        .admin
        .post(&w.app, "/api/v1/review-optional", optional("maps/**"))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let map = changed_copy(&w).await;
    assert_eq!(copy_detail(map).await["can_commit"], false);
    let r = w
        .alice
        .post(&w.app, "/api/v1/requests", direct(map, 2))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    assert!(r.body.contains("needs a review"), "{}", r.body);
}

#[tokio::test]
async fn a_direct_commit_shows_the_impact_check_first_and_needs_a_reason_to_break() {
    const ARCS: &str = "Object sword\nface sword.111\nend\nObject dagger\nface dagger.111\nend\n";
    const ARMOURY: &str =
        "arch map\nname Armoury\nwidth 2\nheight 2\nend\narch dagger\nx 1\ny 1\nend\n";
    let w = setup().await;
    commit_file(&w.repo(), "arch/weapons.arc", ARCS, "Weapons");
    commit_file(&w.repo(), "test/armoury", ARMOURY, "Armoury");
    for (uri, body) in [
        (
            "/api/v1/review-optional",
            json!({ "pattern": "maps/arch/**" }),
        ),
        (
            "/api/v1/grants",
            json!({ "user_id": w.alice_id, "pattern": "maps/**", "permissions": ["commit"] }),
        ),
    ] {
        let r = w.admin.post(&w.app, uri, body).await;
        assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    }
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/arch/weapons.arc" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let copy = r.json()["id"].as_i64().unwrap();
    let new = ARCS.replace("Object dagger\nface dagger.111\nend\n", "");
    let r = save(&w, &w.alice, copy, 1, &new).await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);

    // Alice sees what her copy breaks; Bob cannot look at her copy.
    let uri = format!("/api/v1/copies/{copy}/impact");
    let r = w.alice.get(&w.app, &uri).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let i = r.json();
    assert_eq!(i["affected"][0]["name"], "dagger", "{i}");
    assert_eq!(i["rows"][0]["file"], "maps/test/armoury", "{i}");
    assert_eq!(i["breaking"], 1, "{i}");
    let r = w.alice.get(&w.app, &format!("{uri}?more=true&with=")).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let r = w.bob.get(&w.app, &uri).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);

    // Not committed without a reason, and no request is left behind.
    let direct = |reason: Option<&str>| json!({ "copy_id": copy, "direct": true, "versions": [2], "breaks_reason": reason });
    let r = w.alice.post(&w.app, "/api/v1/requests", direct(None)).await;
    assert_eq!(r.status, StatusCode::UNPROCESSABLE_ENTITY, "{}", r.body);
    assert!(r.body.contains("say why to commit it anyway"), "{}", r.body);
    let list = w
        .alice
        .get(&w.app, "/api/v1/requests?state=closed")
        .await
        .json();
    assert_eq!(list, json!([]), "{list}");
    let list = w.alice.get(&w.app, "/api/v1/requests").await.json();
    assert_eq!(list, json!([]), "{list}");

    // With one, which the commit says.
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/requests",
            direct(Some("The armoury is next.")),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(r.json()["state"], "committed");
    let message = git(&w.repo(), &["log", "-1", "--format=%B"]);
    assert!(message.contains("The armoury is next."), "{message}");
    assert!(message.contains("Committed without review"), "{message}");
}

#[tokio::test]
async fn a_moved_copy_is_committed_as_a_rename() {
    let w = setup().await;
    make_reviewer(&w).await;
    commit_file(&w.repo(), "test/taken", MAP, "Add another map");
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/copies",
            json!({ "path": "maps/test/small" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let copy = r.json()["id"].as_i64().unwrap();
    let to = |path: &str| json!({ "path": path });
    let uri = format!("/api/v1/copies/{copy}/move");

    // Not onto a file in git, nor where it is.
    let r = w.alice.post(&w.app, &uri, to("maps/test/taken")).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    let r = w.alice.post(&w.app, &uri, to("maps/test/small")).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
    // Nor by anyone else.
    let r = w.bob.post(&w.app, &uri, to("maps/test/other")).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND, "{}", r.body);

    // Moved, and moved back: it is the plain copy again.
    let r = w.alice.post(&w.app, &uri, to("maps/test/hall")).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["moved_from"], "maps/test/small");
    let r = w.alice.post(&w.app, &uri, to("maps/test/small")).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert!(r.json().get("moved_from").is_none(), "{}", r.body);

    // Into another folder. Its origin is still the file it came from.
    let r = w.alice.post(&w.app, &uri, to("maps/other/big")).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["path"], "maps/other/big");
    let c = w
        .alice
        .get(&w.app, &format!("/api/v1/copies/{copy}"))
        .await
        .json();
    assert_eq!(c["moved_from"], "maps/test/small");
    assert_eq!(c["changed_in_git"], false);
    assert_eq!(c["path_taken"], false);

    // The same content is still a change to review: the move.
    let r = w
        .alice
        .post(
            &w.app,
            "/api/v1/requests",
            json!({ "copy_id": copy, "title": "Move the small map" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let d = r.json();
    let id = d["id"].as_i64().unwrap();
    assert_eq!(d["files"][0]["path"], "maps/other/big");
    assert_eq!(d["files"][0]["moved_from"], "maps/test/small");
    assert_eq!(d["files"][0]["stale"], false);
    let req = format!("/api/v1/requests/{id}");
    let old = w.bob.get(&w.app, &format!("{req}/content?side=old")).await;
    assert_eq!(old.body, MAP);
    let diff = w.bob.get(&w.app, &format!("{req}/diff")).await.json();
    assert_eq!(diff["changes"]["added"], 0, "{diff}");
    // Not moved again while in review.
    let r = w.alice.post(&w.app, &uri, to("maps/other/huge")).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);

    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 1 })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["state"], "committed", "{}", r.body);
    let files = git(&w.repo(), &["ls-files"]);
    assert!(files.contains("other/big"), "{files}");
    assert!(!files.contains("test/small"), "{files}");
    let message = git(&w.repo(), &["log", "-1", "--format=%B"]);
    assert!(
        message.contains("maps/other/big (moved from maps/test/small)"),
        "{message}"
    );
    let shown = git(&w.repo(), &["show", "--stat", "--format=", "-M", "HEAD"]);
    assert!(shown.contains("=>"), "a rename: {shown}");
}

#[tokio::test]
async fn a_moved_copy_waits_when_its_new_path_is_taken_in_git() {
    let w = setup().await;
    make_reviewer(&w).await;
    let copy = changed_copy(&w).await;
    let r = w
        .alice
        .post(
            &w.app,
            &format!("/api/v1/copies/{copy}/move"),
            json!({ "path": "maps/test/big" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let d = submit(&w, copy).await;
    let id = d["id"].as_i64().unwrap();
    commit_file(&w.repo(), "test/big", MAP, "Someone else's big map");
    let c = w
        .alice
        .get(&w.app, &format!("/api/v1/copies/{copy}"))
        .await
        .json();
    assert_eq!(c["path_taken"], true);
    let d = w
        .bob
        .get(&w.app, &format!("/api/v1/requests/{id}"))
        .await
        .json();
    assert_eq!(d["files"][0]["stale"], true, "{d}");
    let r = review(&w, &w.bob, id, json!({ "action": "approve", "version": 2 })).await;
    assert_ne!(r.status, StatusCode::OK, "{}", r.body);
    let files = git(&w.repo(), &["ls-files"]);
    assert!(files.contains("test/small"), "{files}");
}
