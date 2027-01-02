//! Users and rights: sign-in, sessions and CSRF, grants and roles, the
//! effective permission checker, private copies and the audit log.

mod common;
use axum::http::StatusCode;
use common::*;
use serde_json::json;

const MAP: &str = "arch map\nname Test\nwidth 1\nheight 1\nend\n";
const ADMIN_PW: &str = "admin password";

/// Creates a user as the admin and signs them in through their
/// invitation link.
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
    // The link works once.
    let (r, _) = session_from(
        app,
        "/api/v1/auth/setup",
        json!({ "token": token, "password": "another password" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::GONE);
    (id, s.unwrap())
}

async fn setup() -> (tempfile::TempDir, axum::Router, Session) {
    let dir = tempfile::tempdir().unwrap();
    let maps = dir.path().join("maps");
    let lib = dir.path().join("lib");
    for repo in [&maps, &lib] {
        std::fs::create_dir(repo).unwrap();
        git(repo, &["init", "-q"]);
    }
    commit_file(&maps, "test/small", MAP, "Add map");
    commit_file(&maps, "scorn/town", MAP, "Add town");
    commit_file(&maps, "scorn/npc.msg", "{}\n", "Add dialogue");
    commit_file(&lib, "config/motd", "Hello\n", "Add motd");
    commit_file(&lib, "config/dm_file", "root\n", "Add dm_file");
    let data = dir.path().join("data");
    let repos = format!(
        "[[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\n\
         [[repository]]\nname = \"crossfire-lib\"\npath = {:?}\nmount = \"lib\"\n",
        maps.display().to_string(),
        lib.display().to_string()
    );
    let app = app_with(&data, &repos).await;
    // The first administrator (the old built-in user) gets a password the
    // way its printed setup link would give it.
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

#[tokio::test]
async fn requests_need_a_session() {
    let (_dir, app, admin) = setup().await;
    assert_eq!(get(&app, "/api/v1/health").await.status, StatusCode::OK);
    // Unknown API paths get a JSON error, whatever the method.
    let r = post_json(&app, "/api/v1/no/such/thing", json!({})).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    assert_eq!(r.json()["error"], "no such API endpoint");
    for uri in [
        "/api/v1/files",
        "/api/v1/content/maps/test/small",
        "/api/v1/copies",
        "/api/v1/editor-objects",
        "/api/v1/auth/me",
    ] {
        assert_eq!(
            get(&app, uri).await.status,
            StatusCode::UNAUTHORIZED,
            "{uri}"
        );
    }
    let me = admin.get(&app, "/api/v1/auth/me").await.json();
    assert_eq!(me["name"], "local");
    assert_eq!(me["is_admin"], true);
    assert_eq!(me["single_user"], false);

    // Changes need the CSRF token as well as the cookie.
    let r = send(
        &app,
        "POST",
        "/api/v1/copies",
        &[
            ("cookie", &admin.cookie),
            ("content-type", "application/json"),
        ],
        json!({ "path": "maps/test/small" }).to_string(),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);

    // Signing out ends the session.
    let r = admin.post(&app, "/api/v1/auth/logout", json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(
        admin.get(&app, "/api/v1/auth/me").await.status,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn wrong_passwords_are_held_back_but_never_lock_out() {
    let (_dir, app, _admin) = setup().await;
    let wrong = || {
        session_from(
            &app,
            "/api/v1/auth/login",
            json!({ "name": "local", "password": "wrong password" }),
        )
    };
    // The first wrong password waits 1 s, the second 2 s.
    let t = std::time::Instant::now();
    let (r, s) = wrong().await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    assert!(s.is_none());
    let (r, _) = wrong().await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    assert!(t.elapsed() >= std::time::Duration::from_secs(3));
    // The right password signs in at once.
    let t = std::time::Instant::now();
    let (r, s) = session_from(
        &app,
        "/api/v1/auth/login",
        json!({ "name": "local", "password": ADMIN_PW }),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert!(s.is_some());
    assert!(t.elapsed() < std::time::Duration::from_secs(1));
    // Unknown users get the same answer as wrong passwords.
    let (r, _) = session_from(
        &app,
        "/api/v1/auth/login",
        json!({ "name": "nobody", "password": "whatever1" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn grants_decide_what_users_see_and_edit() {
    let (_dir, app, admin) = setup().await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;

    // Everyone is a builder: maps yes, server files no.
    let files = bob.get(&app, "/api/v1/files").await.json();
    let paths: Vec<&str> = files["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect();
    assert_eq!(
        paths,
        ["maps/scorn/npc.msg", "maps/scorn/town", "maps/test/small"]
    );
    assert_eq!(
        bob.get(&app, "/api/v1/content/lib/config/motd")
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    let r = bob
        .post(&app, "/api/v1/copies", json!({ "path": "lib/config/motd" }))
        .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let perms = bob
        .get(&app, "/api/v1/auth/permissions?path=maps/test/small")
        .await
        .json();
    assert_eq!(perms["permissions"], json!(["read", "edit", "submit"]));

    // An `ops` group may read and edit the motd, but not the dm_file.
    let r = admin
        .post(
            &app,
            "/api/v1/groups",
            json!({ "name": "ops", "members": [bob_id] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let ops = r.json()["id"].as_i64().unwrap();
    for (pattern, perms, effect) in [
        ("lib/config/*", json!(["read", "edit"]), "allow"),
        ("lib/config/dm_file", json!(["read", "edit"]), "deny"),
    ] {
        let r = admin
            .post(
                &app,
                "/api/v1/grants",
                json!({ "group_id": ops, "pattern": pattern, "permissions": perms, "effect": effect }),
            )
            .await;
        assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    }
    assert_eq!(
        bob.get(&app, "/api/v1/content/lib/config/motd").await.body,
        "Hello\n"
    );
    assert_eq!(
        bob.get(&app, "/api/v1/content/lib/config/dm_file")
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    let r = bob
        .post(&app, "/api/v1/copies", json!({ "path": "lib/config/motd" }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);

    // "Why can bob edit this?" names the winning grant.
    let e = admin
        .get(
            &app,
            "/api/v1/permissions/effective?user=bob&path=lib/config/motd",
        )
        .await
        .json();
    let edit = &e["decisions"][1];
    assert_eq!(edit["permission"], "edit");
    assert_eq!(edit["allowed"], true);
    assert_eq!(edit["rule"]["pattern"], "lib/config/*");
    assert_eq!(edit["rule"]["principal"], "ops");
    let e = admin
        .get(
            &app,
            "/api/v1/permissions/effective?user=bob&path=maps/test/small",
        )
        .await
        .json();
    assert_eq!(e["decisions"][0]["rule"]["source"], "role");
    assert_eq!(e["decisions"][0]["rule"]["role"], "Builder");
    // Bob may ask about himself, not about others.
    let r = bob
        .get(
            &app,
            "/api/v1/permissions/effective?user=local&path=maps/test/small",
        )
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    // A user grant to bob denying a region beats the role's maps/**.
    let r = admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": bob_id, "pattern": "maps/scorn/**", "permissions": ["read"], "effect": "deny" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED);
    assert_eq!(
        bob.get(&app, "/api/v1/content/maps/scorn/town")
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        bob.get(&app, "/api/v1/content/maps/test/small")
            .await
            .status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn roles_can_be_changed_and_assigned() {
    let (_dir, app, admin) = setup().await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let roles = admin.get(&app, "/api/v1/roles").await.json();
    let viewer = roles
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "Viewer")
        .unwrap()["id"]
        .as_i64()
        .unwrap();
    let builder = roles
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "Builder")
        .unwrap()
        .clone();
    assert_eq!(builder["groups"], json!([1]));

    // Take Builder away from everyone and make bob a Viewer.
    let mut b = builder.clone();
    b["groups"] = json!([]);
    let r = admin
        .send(&app, "PUT", &format!("/api/v1/roles/{}", builder["id"]), b)
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(
        bob.get(&app, "/api/v1/content/maps/test/small")
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    let r = admin
        .send(
            &app,
            "PUT",
            &format!("/api/v1/roles/{viewer}"),
            json!({ "name": "Viewer", "rules": [{ "pattern": "maps/**", "permissions": ["read"] }], "users": [bob_id] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(
        bob.get(&app, "/api/v1/content/maps/test/small")
            .await
            .status,
        StatusCode::OK
    );
    let r = bob
        .post(&app, "/api/v1/copies", json!({ "path": "maps/test/small" }))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);

    // Bad rules are refused.
    let r = admin
        .post(
            &app,
            "/api/v1/roles",
            json!({ "name": "Bad", "rules": [{ "pattern": "../x", "permissions": ["read"] }] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    // Only administrators manage roles.
    assert_eq!(
        bob.get(&app, "/api/v1/roles").await.status,
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn copies_are_private_to_their_owner() {
    let (_dir, app, admin) = setup().await;
    let (_, bob) = invite(&app, &admin, "bob").await;
    let (_, carol) = invite(&app, &admin, "carol").await;
    let r = bob
        .post(&app, "/api/v1/copies", json!({ "path": "maps/test/small" }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["id"].as_i64().unwrap();
    let uri = format!("/api/v1/copies/{id}");
    assert_eq!(carol.get(&app, &uri).await.status, StatusCode::NOT_FOUND);
    assert_eq!(carol.get(&app, "/api/v1/copies").await.json(), json!([]));
    // Carol may start her own copy of the same file.
    let r = carol
        .post(&app, "/api/v1/copies", json!({ "path": "maps/test/small" }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED);
    // Administrators may look, not change.
    assert_eq!(admin.get(&app, &uri).await.status, StatusCode::OK);
    let r = admin.send(&app, "DELETE", &uri, json!({})).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let r = bob.send(&app, "DELETE", &uri, json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn copies_say_whether_they_can_be_changed() {
    let (_dir, app, admin) = setup().await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let r = bob
        .post(&app, "/api/v1/copies", json!({ "path": "maps/test/small" }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(r.json()["can_edit"], true);
    let id = r.json()["id"].as_i64().unwrap();
    let uri = format!("/api/v1/copies/{id}");
    assert_eq!(bob.get(&app, &uri).await.json()["can_edit"], true);
    assert_eq!(
        bob.get(&app, "/api/v1/copies").await.json()[0]["can_edit"],
        true
    );
    // Administrators may look at it, not change it.
    assert_eq!(admin.get(&app, &uri).await.json()["can_edit"], false);

    // Bob loses `edit` on the map: the copy is still his to read and
    // discard, but no longer to change.
    let r = admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": bob_id, "pattern": "maps/test/**", "permissions": ["edit"], "effect": "deny" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    assert_eq!(bob.get(&app, &uri).await.json()["can_edit"], false);
    assert_eq!(
        bob.get(&app, "/api/v1/copies").await.json()[0]["can_edit"],
        false
    );
    let r = bob
        .send(&app, "PUT", &format!("{uri}/overlay"), json!({}))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    let r = bob.send(&app, "DELETE", &uri, json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn quests_are_listed_from_files_the_user_may_read() {
    let (dir, app, admin) = setup().await;
    let maps = dir.path().join("maps");
    let quest = |name: &str| {
        format!(
            "quest {name}\ntitle The {name}\nstep 10\nend_step\nstep 20\nfinishes_quest\nend_step\nend_quest\n"
        )
    };
    commit_file(&maps, "test/test.quests", &quest("test/Q"), "Add quest");
    commit_file(&maps, "scorn/scorn.quests", &quest("scorn/Q"), "Add quest");
    let all = admin.get(&app, "/api/v1/quests").await.json();
    assert_eq!(
        all["test/Q"],
        json!({ "file": "maps/test/test.quests", "title": "The test/Q", "steps": [10, 20], "finishing": [20] })
    );
    assert_eq!(all["scorn/Q"]["file"], "maps/scorn/scorn.quests");

    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let r = admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": bob_id, "pattern": "maps/scorn/**", "permissions": ["read"], "effect": "deny" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED);
    let mine = bob.get(&app, "/api/v1/quests").await.json();
    assert!(mine.get("test/Q").is_some());
    assert!(mine.get("scorn/Q").is_none());
}

#[tokio::test]
async fn quest_references_come_from_files_the_user_may_read() {
    let (dir, app, admin) = setup().await;
    let maps = dir.path().join("maps");
    commit_file(
        &maps,
        "test/test.quests",
        "quest test/Q\ntitle Q\nstep 10\nend_step\nstep 20\nfinishes_quest\nend_step\nend_quest\n",
        "Add quest",
    );
    commit_file(
        &maps,
        "test/guard.msg",
        r#"{"rules": [{"match": ["hi"], "pre": [["quest", "test/Q", "10"]], "post": [["quest", "test/Q", "20"]], "msg": ["Hi"]}]}"#,
        "Add dialogue",
    );
    commit_file(
        &maps,
        "scorn/gate",
        "arch map\nwidth 3\nheight 3\nend\narch chest\nx 1\ny 2\narch quest_advance_apply\nname test/Q 0>10\nend\nend\n",
        "Add map",
    );
    let all = admin.get(&app, "/api/v1/quest-refs").await.json();
    let refs = all["test/Q"].as_array().unwrap();
    assert_eq!(refs.len(), 3, "{refs:?}");
    assert!(refs.contains(&json!({
        "file": "maps/scorn/gate", "kind": "map", "at": "1, 2",
        "what": "quest_advance_apply on chest moves the player on: 0>10",
        "reads": [{ "from": 0, "to": 0 }], "sets": [10]
    })));
    assert!(
        refs.iter()
            .any(|r| r["file"] == "maps/test/guard.msg" && r["sets"] == json!([20]))
    );

    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let r = admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": bob_id, "pattern": "maps/scorn/**", "permissions": ["read"], "effect": "deny" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED);
    let mine = bob.get(&app, "/api/v1/quest-refs").await.json();
    let refs = mine["test/Q"].as_array().unwrap();
    assert_eq!(refs.len(), 2);
    assert!(refs.iter().all(|r| r["file"] != "maps/scorn/gate"));
}

#[tokio::test]
async fn scene_starters_come_from_files_the_user_may_read() {
    let (dir, app, admin) = setup().await;
    let maps = dir.path().join("maps");
    commit_file(
        &maps,
        "test/dance.animation",
        "[Config]\nvictim= who\nanimation= Dance\n[Dance]\n1 say Hi\n[Bow]\n1 say Bye\n",
        "Add scene",
    );
    commit_file(
        &maps,
        "test/dancer.msg",
        r#"{"rules": [{"match": ["bow"], "pre": [], "post": [["animate", "/test/dance.animation", "Bow"]], "msg": ["Gladly"]}]}"#,
        "Add dialogue",
    );
    commit_file(
        &maps,
        "scorn/stage",
        "arch map\nwidth 3\nheight 3\nend\narch chest\nx 1\ny 2\narch event_user\ntitle Animator\nslaying /test/dance.animation\nend\nend\n",
        "Add map",
    );
    let all = admin.get(&app, "/api/v1/anim-refs").await.json();
    let refs = all["maps/test/dance.animation"].as_array().unwrap();
    assert_eq!(refs.len(), 2, "{refs:?}");
    assert!(refs.contains(&json!({
        "file": "maps/scorn/stage", "kind": "map", "at": "1, 2",
        "what": "event_user on chest starts it", "animation": null, "from_script": true
    })));
    assert!(refs.contains(&json!({
        "file": "maps/test/dancer.msg", "kind": "dialogue", "at": "rule 1 (bow)",
        "what": "the NPC acts it out", "animation": "Bow", "from_script": false
    })));

    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let r = admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": bob_id, "pattern": "maps/scorn/**", "permissions": ["read"], "effect": "deny" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED);
    let mine = bob.get(&app, "/api/v1/anim-refs").await.json();
    let refs = mine["maps/test/dance.animation"].as_array().unwrap();
    assert_eq!(refs.len(), 1);
    assert_eq!(refs[0]["file"], "maps/test/dancer.msg");
}

#[tokio::test]
async fn dialogue_users_come_from_files_the_user_may_read() {
    let (dir, app, admin) = setup().await;
    let maps = dir.path().join("maps");
    commit_file(
        &maps,
        "test/common.msg",
        r#"{"rules": [{"match": ["*"], "pre": [], "post": [], "msg": ["Hm?"]}]}"#,
        "Add dialogue",
    );
    commit_file(
        &maps,
        "test/sage.msg",
        r#"{"rules": [{"include": ["common.msg"]}]}"#,
        "Add dialogue",
    );
    commit_file(
        &maps,
        "scorn/hall",
        "arch map\nwidth 3\nheight 3\nend\narch sage\nname Ottar\nx 1\ny 2\narch npc_dialog\nname /test/common.msg\nend\nend\n",
        "Add map",
    );
    let all = admin.get(&app, "/api/v1/dialogue-refs").await.json();
    let refs = all["maps/test/common.msg"].as_array().unwrap();
    assert_eq!(refs.len(), 2, "{refs:?}");
    assert!(refs.contains(&json!({
        "file": "maps/scorn/hall", "kind": "map", "at": "1, 2",
        "what": "Ottar (sage) speaks it"
    })));
    assert!(refs.contains(&json!({
        "file": "maps/test/sage.msg", "kind": "dialogue", "at": "rule 1",
        "what": "includes it"
    })));

    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let r = admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": bob_id, "pattern": "maps/scorn/**", "permissions": ["read"], "effect": "deny" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED);
    let mine = bob.get(&app, "/api/v1/dialogue-refs").await.json();
    let refs = mine["maps/test/common.msg"].as_array().unwrap();
    assert_eq!(refs.len(), 1);
    assert_eq!(refs[0]["file"], "maps/test/sage.msg");
}

#[tokio::test]
async fn editor_objects_belong_to_their_owner() {
    let (_dir, app, admin) = setup().await;
    let (_, bob) = invite(&app, &admin, "bob").await;
    let (_, carol) = invite(&app, &admin, "carol").await;
    let r = bob
        .post(
            &app,
            "/api/v1/editor-objects",
            json!({ "kind": "random", "name": "Mine", "shared": true, "data": {} }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let id = r.json()["id"].as_i64().unwrap();
    let o = carol
        .get(&app, &format!("/api/v1/editor-objects/{id}"))
        .await
        .json();
    assert_eq!(o["mine"], false);
    assert_eq!(o["owner"], "bob");
    let change = json!({ "name": "Taken", "shared": true, "data": {}, "version": 1 });
    let r = carol
        .send(
            &app,
            "PUT",
            &format!("/api/v1/editor-objects/{id}"),
            change.clone(),
        )
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = admin
        .send(&app, "PUT", &format!("/api/v1/editor-objects/{id}"), change)
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
}

#[tokio::test]
async fn delegated_administrators_grant_inside_their_patterns() {
    let (_dir, app, admin) = setup().await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let (carol_id, carol) = invite(&app, &admin, "carol").await;
    assert_eq!(
        bob.get(&app, "/api/v1/grants").await.status,
        StatusCode::FORBIDDEN
    );
    let r = admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": bob_id, "pattern": "maps/scorn/**", "permissions": ["grant"] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED);
    assert_eq!(
        bob.get(&app, "/api/v1/auth/me").await.json()["can_grant"],
        true
    );

    let r = bob
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": carol_id, "pattern": "maps/scorn/town", "permissions": ["review"] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let perms = carol
        .get(&app, "/api/v1/auth/permissions?path=maps/scorn/town")
        .await
        .json();
    assert_eq!(
        perms["permissions"],
        json!(["read", "edit", "submit", "review"])
    );
    for pattern in ["maps/**", "lib/config/*", "**"] {
        let r = bob
            .post(
                &app,
                "/api/v1/grants",
                json!({ "user_id": carol_id, "pattern": pattern, "permissions": ["read"] }),
            )
            .await;
        assert_eq!(r.status, StatusCode::FORBIDDEN, "{pattern}");
    }
    // Bob sees only the grants he may change.
    let grants = bob.get(&app, "/api/v1/grants").await.json();
    let patterns: Vec<&str> = grants
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g["pattern"].as_str().unwrap())
        .collect();
    assert_eq!(patterns, ["maps/scorn/**", "maps/scorn/town"]);
    // But not users or groups.
    assert_eq!(
        bob.get(&app, "/api/v1/users").await.status,
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn accounts_are_managed_safely() {
    let (_dir, app, admin) = setup().await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let user = |disabled: bool, is_admin: bool| {
        json!({ "name": "bob", "display_name": "Bob", "is_admin": is_admin,
                "disabled": disabled, "groups": [] })
    };
    // Disabling ends bob's sessions.
    let r = admin
        .send(
            &app,
            "PUT",
            &format!("/api/v1/users/{bob_id}"),
            user(true, false),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(
        bob.get(&app, "/api/v1/auth/me").await.status,
        StatusCode::UNAUTHORIZED
    );
    let (r, _) = session_from(
        &app,
        "/api/v1/auth/login",
        json!({ "name": "bob", "password": "bob password" }),
    )
    .await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);

    // The last administrator stays one.
    let r = admin
        .send(
            &app,
            "PUT",
            "/api/v1/users/1",
            json!({ "name": "local", "display_name": "Local", "is_admin": false,
                    "disabled": false, "groups": [] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    let r = admin
        .send(&app, "DELETE", "/api/v1/users/1", json!({}))
        .await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    // Names are unique, ignoring case, as sign-in does.
    for name in ["bob", "BOB"] {
        let r = admin
            .post(&app, "/api/v1/users", json!({ "name": name }))
            .await;
        assert_eq!(r.status, StatusCode::CONFLICT, "{name}");
    }
    let r = admin
        .post(&app, "/api/v1/users", json!({ "name": "bad name" }))
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    // A user who owns nothing can be deleted.
    let r = admin
        .send(
            &app,
            "DELETE",
            &format!("/api/v1/users/{bob_id}"),
            json!({}),
        )
        .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn passwords_can_be_changed() {
    let (_dir, app, admin) = setup().await;
    let (_, bob) = invite(&app, &admin, "bob").await;
    let r = bob
        .post(
            &app,
            "/api/v1/auth/password",
            json!({ "current": "wrong", "new": "a new password" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = bob
        .post(
            &app,
            "/api/v1/auth/password",
            json!({ "current": "bob password", "new": "short" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = bob
        .post(
            &app,
            "/api/v1/auth/password",
            json!({ "current": "bob password", "new": "a new password" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    login(&app, "bob", "a new password").await;
}

#[tokio::test]
async fn the_audit_log_records_changes() {
    let (_dir, app, admin) = setup().await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": bob_id, "pattern": "maps/test/*", "permissions": ["review"] }),
        )
        .await;
    bob.post(&app, "/api/v1/copies", json!({ "path": "maps/test/small" }))
        .await;
    assert_eq!(
        bob.get(&app, "/api/v1/events").await.status,
        StatusCode::FORBIDDEN
    );
    let events = admin.get(&app, "/api/v1/events").await.json();
    let kinds: Vec<&str> = events
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["type"].as_str().unwrap())
        .collect();
    assert_eq!(
        kinds,
        [
            "copy_started",
            "grant_created",
            "password_set",
            "user_created",
            "login"
        ]
    );
    assert_eq!(events[0]["actor"], "bob");
    assert_eq!(events[0]["path"], "maps/test/small");
    assert_eq!(events[1]["payload"]["principal"], "bob");
    let only = admin
        .get(&app, "/api/v1/events?path=maps/test/")
        .await
        .json();
    assert_eq!(only.as_array().unwrap().len(), 2);
    let only = admin.get(&app, "/api/v1/events?actor=bob").await.json();
    assert_eq!(only.as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn users_set_their_own_git_name_and_e_mail() {
    let (_dir, app, admin) = setup().await;
    let (id, alice) = invite(&app, &admin, "alice").await;
    let r = alice.get(&app, "/api/v1/auth/git").await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json(), json!({ "git_name": null, "git_email": null }));
    let put = |body: serde_json::Value| {
        let (app, alice) = (&app, &alice);
        async move { alice.send(app, "PUT", "/api/v1/auth/git", body).await }
    };
    for bad in [
        json!({ "git_email": "not an address" }),
        json!({ "git_email": "a@b>" }),
        json!({ "git_name": "Alice <evil@example.org>" }),
        json!({ "git_name": "Alice\nReviewed-by: x" }),
    ] {
        assert_eq!(
            put(bad.clone()).await.status,
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
    }
    let trusted = || async {
        let r = admin.get(&app, "/api/v1/users").await;
        assert_eq!(r.status, StatusCode::OK, "{}", r.body);
        let j = r.json();
        let users = j.get("users").cloned().unwrap_or(j);
        let me = users
            .as_array()
            .unwrap()
            .iter()
            .find(|u| u["id"] == id)
            .unwrap()
            .clone();
        me["git_email_trusted"].clone()
    };

    // An administrator's address stays trusted while the user keeps it.
    let r = admin
        .send(
            &app,
            "PUT",
            &format!("/api/v1/users/{id}"),
            json!({
                "name": "alice", "display_name": "Alice", "git_email": "alice@example.org",
                "is_admin": false, "disabled": false, "groups": [],
            }),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(trusted().await, true);
    let r = put(json!({ "git_name": " Alice A ", "git_email": "Alice@Example.org" })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(
        r.json(),
        json!({ "git_name": "Alice A", "git_email": "Alice@Example.org" })
    );
    assert_eq!(trusted().await, true);
    // Her own address is not.
    let r = put(json!({ "git_name": "Alice A", "git_email": "a@example.net" })).await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(trusted().await, false);
    // Blank clears them.
    let r = put(json!({ "git_name": "", "git_email": " " })).await;
    assert_eq!(r.json(), json!({ "git_name": null, "git_email": null }));
}

#[tokio::test]
async fn grants_with_kinds_cover_only_those_kinds() {
    let (_dir, app, admin) = setup().await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let r = admin
        .post(
            &app,
            "/api/v1/groups",
            json!({ "name": "mappers", "members": [bob_id] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let mappers = r.json()["id"].as_i64().unwrap();
    // Everyone's `edit` on maps is denied; the mappers' allow names the
    // map kind, so it beats the deny (same pattern, but with kinds) for
    // maps only.
    for (group, kinds, effect) in [(1, json!([]), "deny"), (mappers, json!(["map"]), "allow")] {
        let r = admin
            .post(
                &app,
                "/api/v1/grants",
                json!({ "group_id": group, "pattern": "maps/**", "kinds": kinds,
                        "permissions": ["edit"], "effect": effect }),
            )
            .await;
        assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    }
    let grants = admin.get(&app, "/api/v1/grants").await.json();
    assert!(
        grants
            .as_array()
            .unwrap()
            .iter()
            .any(|g| g["kinds"] == json!(["map"]) && g["principal"] == "mappers")
    );
    let r = bob
        .post(
            &app,
            "/api/v1/copies",
            json!({ "path": "maps/scorn/npc.msg" }),
        )
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{}", r.body);
    let r = bob
        .post(&app, "/api/v1/copies", json!({ "path": "maps/scorn/town" }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);

    // The check names the path's kind and the winning rule's kinds.
    let e = admin
        .get(
            &app,
            "/api/v1/permissions/effective?user=bob&path=maps/scorn/town",
        )
        .await
        .json();
    assert_eq!(e["kind"], "map");
    assert_eq!(e["decisions"][1]["allowed"], true);
    assert_eq!(e["decisions"][1]["rule"]["kinds"], json!(["map"]));
    let e = admin
        .get(
            &app,
            "/api/v1/permissions/effective?user=bob&path=maps/scorn/npc.msg",
        )
        .await
        .json();
    assert_eq!(e["kind"], "dialogue");
    assert_eq!(e["decisions"][1]["allowed"], false);
    assert_eq!(e["decisions"][1]["rule"]["kinds"], json!([]));

    // An unknown kind is refused.
    let r = admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "group_id": mappers, "pattern": "maps/**", "kinds": ["maps"],
                    "permissions": ["read"] }),
        )
        .await;
    assert!(r.status.is_client_error(), "{}", r.body);
}

#[tokio::test]
async fn delegated_grants_stay_inside_the_kinds_of_their_rule() {
    let (_dir, app, admin) = setup().await;
    let (bob_id, bob) = invite(&app, &admin, "bob").await;
    let (carol_id, _carol) = invite(&app, &admin, "carol").await;
    let r = admin
        .post(
            &app,
            "/api/v1/grants",
            json!({ "user_id": bob_id, "pattern": "maps/**", "kinds": ["dialogue", "quest"],
                    "permissions": ["grant"] }),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{}", r.body);
    let grant = |kinds: serde_json::Value| {
        json!({ "user_id": carol_id, "pattern": "maps/scorn/**", "kinds": kinds,
                "permissions": ["review"] })
    };
    for (kinds, status) in [
        (json!(["dialogue"]), StatusCode::CREATED),
        (json!(["quest", "dialogue"]), StatusCode::CREATED),
        (json!(["dialogue", "map"]), StatusCode::FORBIDDEN),
        (json!([]), StatusCode::FORBIDDEN),
    ] {
        let r = bob.post(&app, "/api/v1/grants", grant(kinds.clone())).await;
        assert_eq!(r.status, status, "{kinds}: {}", r.body);
    }
    // Bob sees and may remove only the grants inside his kinds.
    let grants = bob.get(&app, "/api/v1/grants").await.json();
    assert!(
        grants
            .as_array()
            .unwrap()
            .iter()
            .all(|g| g["kinds"] != json!([]))
    );
    assert_eq!(grants.as_array().unwrap().len(), 3);
}
