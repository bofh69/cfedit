//! cfsync against a running Crossfire Creator (single-user): writes, keeps others'
//! and locally changed files, deletes, runs hooks and reports.

use cfsync::{Agent, Config, Hook};
use serde_json::json;
use std::path::Path;

const MAP: &str = "arch map\nname Test\nwidth 1\nheight 1\nend\n";

fn git(dir: &Path, args: &[&str]) {
    let ok = std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.name=T", "-c", "user.email=t@example.org"])
        .args(args)
        .status()
        .unwrap()
        .success();
    assert!(ok, "git {args:?}");
}

fn commit(repo: &Path, rel: &str, content: Option<&str>) {
    let p = repo.join(rel);
    match content {
        Some(c) => {
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, c).unwrap();
            git(repo, &["add", rel]);
        }
        None => git(repo, &["rm", "-q", rel]),
    }
    git(repo, &["commit", "-q", "-m", rel]);
}

#[tokio::test]
async fn syncs_a_profile_into_a_server_s_directories() {
    let dir = tempfile::tempdir().unwrap();
    let repo = dir.path().join("maps-repo");
    std::fs::create_dir(&repo).unwrap();
    git(&repo, &["init", "-q"]);
    commit(&repo, "test/small", Some(MAP));
    commit(&repo, "test/gone", Some(MAP));
    commit(&repo, "scorn/town", Some(MAP));
    let toml = format!(
        "single_user = true\ndata_dir = {:?}\n\
         [[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\n",
        dir.path().join("data").display().to_string(),
        repo.display().to_string()
    );
    let config = crossfire_creator_server::config::Config::from_toml(&toml).unwrap();
    let app = crossfire_creator_server::app(&config).await.unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await });
    let http = reqwest::Client::new();
    let api = |p: &str| format!("{server}/api/v1{p}");

    let p: serde_json::Value = http
        .post(api("/sync/profiles"))
        .json(&json!({ "name": "home", "include": ["maps/**"] }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let profile = p["id"].as_i64().unwrap();

    let data = dir.path().join("crossfire");
    let state = dir.path().join("state");
    let mut cfg = Config::crossfire(&server, "", profile, &state, &data, &dir.path().join("etc"));
    let hook_out = dir.path().join("hook.txt");
    cfg.hooks.push(Hook {
        paths: vec!["maps/test/**".into()],
        command: format!("printf '%s' \"$CFSYNC_CHANGED\" > '{}'", hook_out.display()),
    });
    // Someone else's file is where a map would go.
    std::fs::create_dir_all(data.join("maps/scorn")).unwrap();
    std::fs::write(data.join("maps/scorn/town"), "theirs").unwrap();

    let agent = Agent::new(cfg).unwrap();
    let r = agent.sync_once().await.unwrap();
    assert!(r.errors.is_empty(), "{r:?}");
    assert_eq!(r.changed, ["maps/test/gone", "maps/test/small"]);
    assert_eq!(
        std::fs::read_to_string(data.join("maps/test/small")).unwrap(),
        MAP
    );
    assert_eq!(
        std::fs::read_to_string(data.join("maps/scorn/town")).unwrap(),
        "theirs"
    );
    assert!(r.conflicts[0].contains("did not write"), "{r:?}");
    assert_eq!(
        std::fs::read_to_string(&hook_out).unwrap(),
        "maps/test/gone\nmaps/test/small"
    );

    // Nothing new: nothing written, no hook.
    std::fs::remove_file(&hook_out).unwrap();
    let r = agent.sync_once().await.unwrap();
    assert!(r.changed.is_empty(), "{r:?}");
    assert!(!hook_out.exists());

    // A copy laid on, over a file changed on the server: that is kept.
    let c: serde_json::Value = http
        .post(api("/copies"))
        .json(&json!({ "path": "maps/test/small" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let copy = c["id"].as_i64().unwrap();
    let wide = MAP.replace("width 1", "width 2");
    let saved = http
        .post(api(&format!("/copies/{copy}/versions")))
        .header("content-type", "text/plain")
        .header("if-match", "1")
        .body(wide.clone())
        .send()
        .await
        .unwrap();
    assert!(saved.status().is_success());
    let put = http
        .put(api(&format!("/sync/profiles/{profile}")))
        .json(&json!({ "name": "home", "include": ["maps/**"],
                       "overlays": [{ "kind": "copy", "id": copy }] }))
        .send()
        .await
        .unwrap();
    assert!(put.status().is_success());
    std::fs::write(data.join("maps/test/small"), "edited here").unwrap();
    // A file gone from git goes from the server.
    commit(&repo, "test/gone", None);

    let r = agent.sync_once().await.unwrap();
    assert!(r.errors.is_empty(), "{r:?}");
    assert_eq!(
        std::fs::read_to_string(data.join("maps/test/small")).unwrap(),
        wide
    );
    assert!(!data.join("maps/test/gone").exists());
    assert!(r.conflicts.iter().any(|c| c.contains("kept as")), "{r:?}");
    let kept: Vec<_> = std::fs::read_dir(data.join("maps/test"))
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("small.local-"))
        .collect();
    assert_eq!(
        std::fs::read_to_string(kept[0].path()).unwrap(),
        "edited here"
    );

    // Crossfire Creator shows what the agent did.
    let p: serde_json::Value = http
        .get(api(&format!("/sync/profiles/{profile}")))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(p["status"]["generation"], r.generation, "{p}");
    assert_eq!(p["status"]["changed"], 2, "{p}");

    // A watch from the current generation returns at the next save.
    let g = r.generation;
    let watcher = tokio::spawn(async move { agent.watch(g).await });
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    let saved = http
        .post(api(&format!("/copies/{copy}/versions")))
        .header("content-type", "text/plain")
        .header("if-match", "2")
        .body(MAP.replace("width 1", "width 3"))
        .send()
        .await
        .unwrap();
    assert!(saved.status().is_success());
    let next = tokio::time::timeout(std::time::Duration::from_secs(10), watcher)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(next, g + 1);
}
