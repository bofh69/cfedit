//! Sync profiles: the manifest of what a user's own server should hold,
//! its generations, the blobs, the watch and the agent's status.

mod common;
use axum::body::Body;
use axum::http::StatusCode;
use common::*;
use serde_json::{Value, json};

const MAP: &str = "arch map\nname Test\nwidth 1\nheight 1\nend\n";
const ADMIN_PW: &str = "admin password";

struct Env {
    dir: tempfile::TempDir,
    app: axum::Router,
    admin: Session,
}

impl Env {
    fn maps(&self) -> std::path::PathBuf {
        self.dir.path().join("maps")
    }
}

async fn setup() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let maps = dir.path().join("maps");
    std::fs::create_dir(&maps).unwrap();
    git(&maps, &["init", "-q"]);
    commit_file(&maps, "test/small", MAP, "Add map");
    commit_file(&maps, "scorn/town", MAP, "Add town");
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
    Env { dir, app, admin }
}

async fn user(env: &Env, name: &str) -> Session {
    let r = env
        .admin
        .post(&env.app, "/api/v1/users", json!({ "name": name }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let token = r.json()["setup_token"].as_str().unwrap().to_string();
    let (r, s) = session_from(
        &env.app,
        "/api/v1/auth/setup",
        json!({ "token": token, "password": format!("{name} password") }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    s.unwrap()
}

async fn save(env: &Env, s: &Session, copy: i64, version: i64, body: &str) {
    let r = send(
        &env.app,
        "POST",
        &format!("/api/v1/copies/{copy}/versions"),
        &[
            ("cookie", &s.cookie),
            ("x-csrf-token", &s.csrf),
            ("content-type", "text/plain"),
            ("if-match", &version.to_string()),
        ],
        Body::from(body.to_string()),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
}

fn entry<'a>(manifest: &'a Value, path: &str) -> Option<&'a Value> {
    manifest["files"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["path"] == path)
}

#[tokio::test]
async fn a_profile_is_a_manifest_of_git_and_overlays() {
    let env = setup().await;
    let alice = user(&env, "alice").await;
    let bob = user(&env, "bob").await;

    let r = alice
        .post(
            &env.app,
            "/api/v1/sync/profiles",
            json!({ "name": "Test server", "include": ["maps/test/**"] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["id"].as_i64().unwrap();
    let uri = format!("/api/v1/sync/profiles/{id}");
    let r = alice
        .post(
            &env.app,
            "/api/v1/sync/profiles",
            json!({ "name": "Test server" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    let r = alice
        .post(
            &env.app,
            "/api/v1/sync/profiles",
            json!({ "name": "x", "pins": { "nowhere": "HEAD" } }),
        )
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);

    // Git's files, named by their blob ids; only what is included.
    let m = alice.get(&env.app, &format!("{uri}/manifest")).await.json();
    let first = m["generation"].as_i64().unwrap();
    assert_eq!(first, 1, "{m}");
    let small = entry(&m, "maps/test/small").expect("the map is listed");
    let oid = git(&env.maps(), &["rev-parse", "HEAD:test/small"]);
    assert_eq!(small["id"], oid.trim());
    assert_eq!(small["size"], MAP.len());
    assert!(entry(&m, "maps/scorn/town").is_none(), "{m}");
    // Asked again, nothing changed.
    let again = alice.get(&env.app, &format!("{uri}/manifest")).await.json();
    assert_eq!(again["generation"], first);

    // Others cannot see it.
    assert_eq!(bob.get(&env.app, &uri).await.status, StatusCode::NOT_FOUND);
    let r = bob.get(&env.app, &format!("{uri}/manifest")).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);

    // A copy laid on: its bytes, under the id git would give them.
    let r = alice
        .post(
            &env.app,
            "/api/v1/copies",
            json!({ "path": "maps/test/small" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let copy = r.json()["id"].as_i64().unwrap();
    let wide = MAP.replace("width 1", "width 2");
    save(&env, &alice, copy, 1, &wide).await;
    let r = alice
        .send(
            &env.app,
            "PUT",
            &uri,
            json!({ "name": "Test server", "include": ["maps/test/**"],
                    "overlays": [{ "kind": "copy", "id": copy }] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    // The list says the generation the manifest will have only when asked
    // for fresh generations.
    let list = alice.get(&env.app, "/api/v1/sync/profiles").await.json();
    assert_eq!(list[0]["generation"], first, "{list}");
    let list = alice
        .get(&env.app, "/api/v1/sync/profiles?fresh=true")
        .await
        .json();
    assert_eq!(list[0]["generation"], first + 1, "{list}");
    let m = alice.get(&env.app, &format!("{uri}/manifest")).await.json();
    assert_eq!(m["generation"], first + 1, "{m}");
    let small = entry(&m, "maps/test/small").unwrap().clone();
    let id_of_wide = crossfire_creator_server::sync::git_blob_id(wide.as_bytes(), false);
    assert_eq!(small["id"], id_of_wide);

    // Its blob, alone or in a batch; nothing that is not listed.
    let r = alice
        .get(&env.app, &format!("{uri}/blobs/{id_of_wide}"))
        .await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body, wide);
    let r = alice
        .get(
            &env.app,
            &format!(
                "{uri}/blobs/{}",
                git(&env.maps(), &["rev-parse", "HEAD:scorn/town"]).trim()
            ),
        )
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let r = alice
        .post(
            &env.app,
            &format!("{uri}/blobs"),
            json!({ "ids": [id_of_wide] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.body, format!("{id_of_wide} {}\n{wide}\n", wide.len()));

    // A watch returns when the copy is saved.
    let generation = m["generation"].as_i64().unwrap();
    let watch = {
        let (app, s) = (
            env.app.clone(),
            Session {
                cookie: alice.cookie.clone(),
                csrf: alice.csrf.clone(),
            },
        );
        let uri = format!("{uri}/watch?since={generation}");
        tokio::spawn(async move { s.get(&app, &uri).await })
    };
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    save(&env, &alice, copy, 2, &MAP.replace("width 1", "width 3")).await;
    let r = tokio::time::timeout(std::time::Duration::from_secs(10), watch)
        .await
        .expect("the watch returns")
        .unwrap();
    assert_eq!(r.json()["generation"], generation + 1, "{}", r.body);

    // And when git moves (seen within seconds).
    commit_file(&env.maps(), "test/new", MAP, "Another");
    let r = alice
        .get(&env.app, &format!("{uri}/watch?since={}", generation + 1))
        .await;
    assert_eq!(r.json()["generation"], generation + 2, "{}", r.body);
    let m = alice.get(&env.app, &format!("{uri}/manifest")).await.json();
    assert!(entry(&m, "maps/test/new").is_some(), "{m}");

    // The agent's report.
    let r = alice
        .send(
            &env.app,
            "PUT",
            &format!("{uri}/status"),
            json!({ "generation": generation + 2, "changed": 2, "agent": "testhost" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);
    let p = alice.get(&env.app, &uri).await.json();
    assert_eq!(p["status"]["generation"], generation + 2, "{p}");
    assert_eq!(p["status"]["agent"], "testhost");
    assert!(p["status_at"].is_string());

    // Deleted.
    let r = alice.send(&env.app, "DELETE", &uri, json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    let list = alice.get(&env.app, "/api/v1/sync/profiles").await.json();
    assert_eq!(list, json!([]));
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

#[tokio::test]
async fn a_token_for_a_sync_profile_does_only_that() {
    let env = setup().await;
    let alice = user(&env, "alice").await;
    let bob = user(&env, "bob").await;
    let make = |s: &Session, name: &str| {
        let (app, s) = (
            env.app.clone(),
            Session {
                cookie: s.cookie.clone(),
                csrf: s.csrf.clone(),
            },
        );
        let name = name.to_string();
        async move {
            let r = s
                .post(&app, "/api/v1/sync/profiles", json!({ "name": name }))
                .await;
            assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
            r.json()["id"].as_i64().unwrap()
        }
    };
    let home = make(&alice, "home").await;
    let other = make(&alice, "other").await;
    let bobs = make(&bob, "bob's").await;

    // Only for a profile of one's own; no scope needed.
    let r = alice
        .post(
            &env.app,
            "/api/v1/me/tokens",
            json!({ "name": "x", "sync_profile": bobs, "expires_days": 30 }),
        )
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
    let r = alice
        .post(
            &env.app,
            "/api/v1/me/tokens",
            json!({ "name": "cfsync at home", "sync_profile": home }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(r.json()["sync_profile_id"], home);
    let token = r.json()["token"].as_str().unwrap().to_string();
    let list = alice.get(&env.app, "/api/v1/me/tokens").await.json();
    assert_eq!(list["tokens"][0]["sync_profile_id"], home, "{list}");

    // What cfsync does.
    let p = format!("/api/v1/sync/profiles/{home}");
    let r = bearer(&env, &token, "GET", &p, Value::Null).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let m = bearer(&env, &token, "GET", &format!("{p}/manifest"), Value::Null).await;
    assert_eq!(m.status, StatusCode::OK, "{}", m.body);
    let m = m.json();
    let blob = m["files"][0]["id"].as_str().unwrap();
    let g = m["generation"].as_i64().unwrap();
    let r = bearer(
        &env,
        &token,
        "GET",
        &format!("{p}/blobs/{blob}"),
        Value::Null,
    )
    .await;
    assert_eq!(r.status, StatusCode::OK);
    let r = bearer(
        &env,
        &token,
        "POST",
        &format!("{p}/blobs"),
        json!({ "ids": [blob] }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK);
    let r = bearer(
        &env,
        &token,
        "GET",
        &format!("{p}/watch?since={}", g - 1),
        Value::Null,
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let r = bearer(
        &env,
        &token,
        "PUT",
        &format!("{p}/status"),
        json!({ "generation": g }),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT, "{}", r.body);

    // Nothing else.
    for (method, uri, body) in [
        ("GET", "/api/v1/files".to_string(), Value::Null),
        (
            "GET",
            "/api/v1/content/maps/test/small".to_string(),
            Value::Null,
        ),
        ("GET", "/api/v1/sync/profiles".to_string(), Value::Null),
        (
            "GET",
            format!("/api/v1/sync/profiles/{other}/manifest"),
            Value::Null,
        ),
        ("PUT", p.clone(), json!({ "name": "renamed" })),
        ("DELETE", p.clone(), Value::Null),
        (
            "POST",
            "/api/v1/copies".to_string(),
            json!({ "path": "maps/test/small" }),
        ),
    ] {
        let r = bearer(&env, &token, method, &uri, body).await;
        assert_eq!(
            r.status,
            StatusCode::FORBIDDEN,
            "{method} {uri}: {}",
            r.body
        );
        assert!(r.body.contains("sync profile"), "{}", r.body);
    }

    // It goes with its profile.
    let r = alice.send(&env.app, "DELETE", &p, json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    let r = bearer(&env, &token, "GET", &format!("{p}/manifest"), Value::Null).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED, "{}", r.body);
    let list = alice.get(&env.app, "/api/v1/me/tokens").await.json();
    assert_eq!(list["tokens"], json!([]));
}

#[tokio::test]
async fn a_profile_is_exported_as_a_tar_gz() {
    let env = setup().await;
    let alice = user(&env, "alice").await;
    let r = alice
        .post(
            &env.app,
            "/api/v1/copies",
            json!({ "path": "maps/test/small" }),
        )
        .await;
    let copy = r.json()["id"].as_i64().unwrap();
    let wide = MAP.replace("width 1", "width 2");
    save(&env, &alice, copy, 1, &wide).await;
    let r = alice
        .post(
            &env.app,
            "/api/v1/sync/profiles",
            json!({ "name": "My test server!", "include": ["maps/**"],
                    "overlays": [{ "kind": "copy", "id": copy }] }),
        )
        .await;
    let id = r.json()["id"].as_i64().unwrap();

    let res = get_raw(&env, &alice, &format!("/api/v1/sync/profiles/{id}/export")).await;
    assert_eq!(res.0, StatusCode::OK);
    assert_eq!(res.1["content-type"], "application/gzip");
    assert_eq!(
        res.1["content-disposition"],
        "attachment; filename=\"My-test-server-1.tar.gz\""
    );
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(&res.2[..]));
    let mut got = std::collections::BTreeMap::new();
    for e in archive.entries().unwrap() {
        let mut e = e.unwrap();
        let path = e.path().unwrap().to_string_lossy().into_owned();
        let mut text = String::new();
        std::io::Read::read_to_string(&mut e, &mut text).unwrap();
        got.insert(path, text);
    }
    assert_eq!(
        got.keys().collect::<Vec<_>>(),
        ["maps/scorn/town", "maps/test/small"]
    );
    assert_eq!(got["maps/test/small"], wide);
    assert_eq!(got["maps/scorn/town"], MAP);

    // Only the owner's.
    let bob = user(&env, "bob").await;
    let r = bob
        .get(&env.app, &format!("/api/v1/sync/profiles/{id}/export"))
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
}

/// A GET with the session, keeping the headers and the raw bytes.
async fn get_raw(
    env: &Env,
    s: &Session,
    uri: &str,
) -> (
    StatusCode,
    std::collections::HashMap<String, String>,
    Vec<u8>,
) {
    let req = axum::http::Request::get(uri)
        .header("cookie", &s.cookie)
        .body(Body::empty())
        .unwrap();
    let res = tower::ServiceExt::oneshot(env.app.clone(), req)
        .await
        .unwrap();
    let status = res.status();
    let headers = res
        .headers()
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or("").to_string()))
        .collect();
    let body = axum::body::to_bytes(res.into_body(), usize::MAX)
        .await
        .unwrap()
        .to_vec();
    (status, headers, body)
}

#[tokio::test]
async fn a_moved_copy_takes_its_old_path_away() {
    let env = setup().await;
    let alice = user(&env, "alice").await;
    let r = alice
        .post(
            &env.app,
            "/api/v1/copies",
            json!({ "path": "maps/test/small" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let copy = r.json()["id"].as_i64().unwrap();
    let r = alice
        .post(
            &env.app,
            "/api/v1/sync/profiles",
            json!({ "name": "Home", "include": ["maps/test/**"],
                    "overlays": [{ "kind": "copy", "id": copy }] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["id"].as_i64().unwrap();
    let manifest = format!("/api/v1/sync/profiles/{id}/manifest");
    let before = alice.get(&env.app, &manifest).await.json();
    assert!(entry(&before, "maps/test/small").is_some());

    let r = alice
        .post(
            &env.app,
            &format!("/api/v1/copies/{copy}/move"),
            json!({ "path": "maps/test/big" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    let after = alice.get(&env.app, &manifest).await.json();
    assert!(entry(&after, "maps/test/small").is_none(), "{after}");
    assert!(entry(&after, "maps/test/big").is_some(), "{after}");
    assert!(after["generation"].as_i64() > before["generation"].as_i64());
}
