//! API tests against a throw-away git repository.

use axum::body::Body;
use axum::http::{Request, StatusCode};
use crossfire_creator_server::config::Config;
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

async fn setup() -> (tempfile::TempDir, axum::Router) {
    let dir = tempfile::tempdir().unwrap();
    let repo = &dir.path().join("repo");
    std::fs::create_dir(repo).unwrap();
    git(repo, &["init", "-q"]);
    std::fs::create_dir(repo.join("test")).unwrap();
    std::fs::write(repo.join("test/small"), MAP).unwrap();
    std::fs::write(repo.join("README"), "hello\n").unwrap();
    std::fs::write(repo.join(".gitignore"), "*.tmp\n").unwrap();
    std::fs::create_dir(repo.join(".github")).unwrap();
    std::fs::write(repo.join(".github/ci.yml"), "on: push\n").unwrap();
    std::fs::write(repo.join("test/.hidden_map"), MAP).unwrap();
    git(repo, &["add", "."]);
    git(repo, &["commit", "-q", "-m", "Add test map"]);
    let config = Config::from_toml(&format!(
        "single_user = true\ndata_dir = {:?}\n[[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\n",
        dir.path().join("data").display().to_string(),
        repo.display().to_string()
    ))
    .unwrap();
    let app = crossfire_creator_server::app(&config).await.unwrap();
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
    let (_dir, app) = setup().await;
    let (status, body) = get(&app, "/api/v1/files").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("\"maps/test/small\""), "{body}");
    assert!(body.contains("\"maps/README\""), "{body}");
    let (_, body) = get(&app, "/api/v1/files?q=small").await;
    assert!(!body.contains("README"), "{body}");
}

#[tokio::test]
async fn files_stop_at_the_limit_and_say_so() {
    let (_dir, app) = setup().await;
    let (_, all) = get(&app, "/api/v1/files").await;
    let all: serde_json::Value = serde_json::from_str(&all).unwrap();
    let total = all["files"].as_array().unwrap().len();
    assert!(total >= 2, "{all}");
    assert_eq!(all["truncated"], false);

    let (status, body) = get(&app, &format!("/api/v1/files?limit={}", total - 1)).await;
    assert_eq!(status, StatusCode::OK);
    let cut: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(cut["files"].as_array().unwrap().len(), total - 1, "{body}");
    assert_eq!(cut["truncated"], true);

    // Exactly as many files as the limit is not truncation.
    let (_, body) = get(&app, &format!("/api/v1/files?limit={total}")).await;
    let exact: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(exact["files"].as_array().unwrap().len(), total);
    assert_eq!(exact["truncated"], false);
}

#[tokio::test]
async fn serves_content_and_map_view() {
    let (_dir, app) = setup().await;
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
    let (_dir, app) = setup().await;
    let (status, body) = get(&app, "/api/v1/history/maps/test/small").await;
    assert_eq!(status, StatusCode::OK);
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v[0]["subject"], "Add test map");
    assert_eq!(v[0]["author"], "Test");
}

#[tokio::test]
async fn diffs_two_commits() {
    let (dir, app) = setup().await;
    let repo = &dir.path().join("repo");
    let first = String::from_utf8(
        Command::new("git")
            .arg("-C")
            .arg(repo)
            .args(["rev-parse", "HEAD"])
            .output()
            .unwrap()
            .stdout,
    )
    .unwrap()
    .trim()
    .to_string();
    std::fs::write(
        repo.join("test/small"),
        MAP.replace("name Test map", "name Changed")
            .replace("arch wall\nx 1\nend\n", "arch door\nx 1\nend\n"),
    )
    .unwrap();
    git(repo, &["commit", "-qam", "Change it"]);
    let (status, body) = get(
        &app,
        &format!("/api/v1/diff/maps/test/small?from={}", &first[..9]),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["from"], first);
    assert_eq!(
        (v["added"].as_u64(), v["removed"].as_u64()),
        (Some(2), Some(2))
    );
    assert_eq!(v["hunks"][0]["old_start"], 1);
    assert!(
        v["hunks"][0]["lines"]
            .as_array()
            .unwrap()
            .contains(&"+name Changed".into()),
        "{body}"
    );
    let s = &v["structure"];
    assert_eq!(s["kind"], "map");
    assert_eq!(s["header"][0]["key"], "name");
    let tile = &s["tiles"][0];
    assert_eq!((tile["x"].as_i64(), tile["y"].as_i64()), (Some(1), Some(0)));
    assert_eq!(tile["objects"][0]["change"], "added");
    assert_eq!(tile["objects"][0]["arch"], "door");
    assert_eq!(tile["objects"][1]["change"], "removed");

    // Without `from`: the whole file is new.
    let (status, body) = get(&app, &format!("/api/v1/diff/maps/test/small?to={first}")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["added"].as_u64(), Some(MAP.lines().count() as u64));
    assert_eq!(v["hunks"][0]["lines"][0], "+arch map");

    let (status, _) = get(&app, "/api/v1/diff/maps/test/small?from=HEAD~1").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = get(&app, &format!("/api/v1/diff/maps/nope?from={first}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = get(&app, "/api/v1/diff/maps/.gitignore").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn hides_dot_files() {
    let (_dir, app) = setup().await;
    let (status, body) = get(&app, "/api/v1/files").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("maps/README"), "{body}");
    assert!(!body.contains(".git"), "{body}");
    assert!(!body.contains(".hidden"), "{body}");
    for uri in [
        "/api/v1/content/maps/.gitignore",
        "/api/v1/content/maps/.github/ci.yml",
        "/api/v1/history/maps/.gitignore",
        "/api/v1/map/maps/test/.hidden_map",
    ] {
        assert_eq!(get(&app, uri).await.0, StatusCode::NOT_FOUND, "{uri}");
    }
}

#[tokio::test]
async fn rejects_bad_input() {
    let (_dir, app) = setup().await;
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

async fn setup_arches() -> (tempfile::TempDir, axum::Router) {
    let dir = tempfile::tempdir().unwrap();
    let repo = &dir.path().join("repo");
    std::fs::create_dir(repo).unwrap();
    git(repo, &["init", "-q"]);
    std::fs::create_dir(repo.join("floor")).unwrap();
    std::fs::write(
        repo.join("floor/grass.arc"),
        "Object grass\nface grass.111\nis_floor 1\nend\n",
    )
    .unwrap();
    std::fs::write(repo.join("floor/grass.base.111.png"), b"\x89PNG fake").unwrap();
    std::fs::write(
        repo.join("floor/titan.arc"),
        "Object titan\nanimation titan\nend\nMore\nObject titan_2\nx -1\ny -1\nend\n",
    )
    .unwrap();
    std::fs::write(
        repo.join("floor/titan.face"),
        "animation titan\nfacings 2\ntitan.x71\ntitan.x72\nmina\nface grass.111\nsmoothface grass_S.111\nend\n",
    )
    .unwrap();
    git(repo, &["add", "."]);
    git(repo, &["commit", "-q", "-m", "Add arches"]);
    let config = Config::from_toml(&format!(
        "single_user = true\ndata_dir = {:?}\n[[repository]]\nname = \"crossfire-arch\"\npath = {:?}\nmount = \"arch\"\narches = true\n",
        dir.path().join("data").display().to_string(),
        repo.display().to_string()
    ))
    .unwrap();
    (dir, crossfire_creator_server::app(&config).await.unwrap())
}

#[tokio::test]
async fn arch_index_and_faces() {
    let (_dir, app) = setup_arches().await;
    let (status, body) = get(&app, "/api/v1/arches").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["tile_size"], 32);
    assert_eq!(v["arches"]["grass"]["face"], "grass.111");
    assert_eq!(v["arches"]["grass"]["is_floor"], true);
    assert_eq!(
        v["arches"]["titan"]["bounds"],
        serde_json::json!([-1, -1, 0, 0])
    );
    assert_eq!(v["animations"]["titan"], "titan.x71");
    assert_eq!(v["smooth_faces"]["grass.111"], "grass_S.111");

    let (status, body) = get(&app, "/api/v1/faces/grass.111").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.ends_with("PNG fake"), "{body:?}");
    let (status, _) = get(&app, "/api/v1/faces/nope.111").await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, body) = get(&app, "/api/v1/face-index").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["faces"]["grass.111"], "floor/grass.base.111.png");
    assert_eq!(v["animations"]["titan"]["file"], "floor/titan.face");
    assert_eq!(v["animations"]["titan"]["frames"][0], "titan.x71");
    assert_eq!(v["animations"]["titan"]["facings"], 2);
}

#[tokio::test]
async fn arch_definitions() {
    let (_dir, app) = setup_arches().await;
    let (status, body) = get(&app, "/api/v1/arches/grass").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(
        v["attrs"],
        serde_json::json!([["face", "grass.111"], ["is_floor", "1"]])
    );
    assert_eq!(v["source"], "floor/grass.arc");
    // A tail part is not an arch of its own.
    let (status, _) = get(&app, "/api/v1/arches/titan_2").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = get(&app, "/api/v1/arches/nope").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn no_arch_repository() {
    let (_dir, app) = setup().await;
    let (status, _) = get(&app, "/api/v1/arches").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn exits_into_a_map() {
    let (dir, app) = setup().await;
    let repo = &dir.path().join("repo");
    std::fs::write(
        repo.join("test/door"),
        "arch map\nwidth 3\nend\narch gate\ntype 66\nx 2\nslaying small\nhp 1\nend\narch gate\ntype 66\nslaying /test/small\nhp -1\nsp -1\nend\n",
    )
    .unwrap();
    git(repo, &["add", "."]);
    git(repo, &["commit", "-q", "-m", "Add a door"]);
    let (status, body) = get(&app, "/api/v1/exits-into/maps/test/small").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    // The way to the entry point is left out.
    assert_eq!(
        v,
        serde_json::json!([{"file": "maps/test/door", "x": 2, "y": 0, "arch": "gate", "hp": 1, "sp": 0}])
    );
    let (status, _) = get(&app, "/api/v1/exits-into/maps/../x").await;
    assert!(status == StatusCode::BAD_REQUEST || status == StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_repository_with_dirs_shows_only_them() {
    let dir = tempfile::tempdir().unwrap();
    let repo = &dir.path().join("server");
    for d in ["lib/config", "doc", "server"] {
        std::fs::create_dir_all(repo.join(d)).unwrap();
    }
    std::fs::write(repo.join("lib/config/motd"), "Hello\n").unwrap();
    std::fs::write(repo.join("doc/commands.txt"), "say\n").unwrap();
    std::fs::write(repo.join("server/main.c"), "int main;\n").unwrap();
    std::fs::write(repo.join("README.rst"), "crossfire\n").unwrap();
    std::fs::write(repo.join("libxyz"), "not lib\n").unwrap();
    git(repo, &["init", "-q"]);
    git(repo, &["add", "."]);
    git(repo, &["commit", "-q", "-m", "Add server"]);
    let config = Config::from_toml(&format!(
        "single_user = true\ndata_dir = {:?}\n[[repository]]\nname = \"crossfire-server\"\npath = {:?}\ndirs = [\"lib\", \"doc\"]\n",
        dir.path().join("data").display().to_string(),
        repo.display().to_string()
    ))
    .unwrap();
    let app = crossfire_creator_server::app(&config).await.unwrap();

    let (_, body) = get(&app, "/api/v1/files").await;
    let files: serde_json::Value = serde_json::from_str(&body).unwrap();
    let paths: Vec<&str> = files["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect();
    assert_eq!(paths, ["doc/commands.txt", "lib/config/motd"]);
    let (status, body) = get(&app, "/api/v1/content/lib/config/motd").await;
    assert_eq!((status, body.as_str()), (StatusCode::OK, "Hello\n"));
    for hidden in ["server/main.c", "README.rst", "libxyz"] {
        let (status, _) = get(&app, &format!("/api/v1/content/{hidden}")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{hidden}");
    }
}
