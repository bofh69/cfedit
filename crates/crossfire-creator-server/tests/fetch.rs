//! Fetching from upstream: manual trigger, webhook checks, refusing to
//! overwrite local commits.

mod common;
use axum::body::Body;
use axum::http::StatusCode;
use common::*;
use std::path::Path;

async fn setup() -> (tempfile::TempDir, axum::Router) {
    let dir = tempfile::tempdir().unwrap();
    let upstream = dir.path().join("upstream");
    std::fs::create_dir(&upstream).unwrap();
    git(&upstream, &["init", "-q", "-b", "master"]);
    commit_file(&upstream, "README", "hello\n", "Initial");
    let work = dir.path().join("work");
    git(
        dir.path(),
        &[
            "clone",
            "-q",
            upstream.to_str().unwrap(),
            work.to_str().unwrap(),
        ],
    );
    let app = app_for(
        &dir.path().join("data"),
        &format!(
            "[[repository]]\nname = \"crossfire-maps\"\npath = {:?}\nmount = \"maps\"\nwebhook_secret = \"s3cret\"\n",
            work.display().to_string()
        ),
    )
    .await;
    (dir, app)
}

fn upstream(dir: &tempfile::TempDir) -> std::path::PathBuf {
    dir.path().join("upstream")
}

fn work(dir: &tempfile::TempDir) -> std::path::PathBuf {
    dir.path().join("work")
}

fn head(repo: &Path) -> String {
    git(repo, &["rev-parse", "HEAD"])
}

#[tokio::test]
async fn manual_fetch_fast_forwards() {
    let (dir, app) = setup().await;
    let new_head = commit_file(&upstream(&dir), "test/map", "arch map\nend\n", "Add map");

    let r = send(
        &app,
        "POST",
        "/api/v1/repositories/crossfire-maps/fetch",
        &[],
        Body::empty(),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(r.json()["after"], new_head);
    assert_eq!(r.json()["skipped"], false);
    assert!(
        get(&app, "/api/v1/files")
            .await
            .body
            .contains("maps/test/map")
    );

    // A second request right away is skipped.
    let r = send(
        &app,
        "POST",
        "/api/v1/repositories/crossfire-maps/fetch",
        &[],
        Body::empty(),
    )
    .await;
    assert_eq!(r.json()["skipped"], true);

    let r = send(
        &app,
        "POST",
        "/api/v1/repositories/nope/fetch",
        &[],
        Body::empty(),
    )
    .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn webhook_needs_the_secret() {
    let (dir, app) = setup().await;
    let new_head = commit_file(&upstream(&dir), "test/map", "arch map\nend\n", "Add map");

    let uri = "/api/v1/hooks/git/crossfire-maps";
    let r = send(&app, "POST", uri, &[], Body::from("{}")).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    let r = send(
        &app,
        "POST",
        uri,
        &[("x-gitlab-token", "wrong")],
        Body::from("{}"),
    )
    .await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    assert_ne!(head(&work(&dir)), new_head);

    let r = send(
        &app,
        "POST",
        uri,
        &[("x-gitlab-token", "s3cret")],
        Body::from("{}"),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(head(&work(&dir)), new_head);
}

#[tokio::test]
async fn diverged_clone_is_left_alone() {
    let (dir, app) = setup().await;
    commit_file(&upstream(&dir), "a", "upstream\n", "Upstream change");
    let local = commit_file(&work(&dir), "b", "local\n", "Local change");

    let r = send(
        &app,
        "POST",
        "/api/v1/repositories/crossfire-maps/fetch",
        &[],
        Body::empty(),
    )
    .await;
    assert_eq!(r.status, StatusCode::BAD_GATEWAY, "{}", r.body);
    assert_eq!(head(&work(&dir)), local);
}

#[tokio::test]
async fn creators_own_unpushed_commits_are_rebased() {
    let (dir, app) = setup().await;
    let upstream_head = commit_file(&upstream(&dir), "a", "upstream\n", "Upstream change");
    // A commit by Crossfire Creator (its default identity), not pushed.
    let work = work(&dir);
    std::fs::write(work.join("b"), "ours\n").unwrap();
    git(&work, &["add", "b"]);
    git(
        &work,
        &[
            "-c",
            "user.name=Crossfire Creator",
            "-c",
            "user.email=crossfire-creator@localhost",
            "commit",
            "-q",
            "-m",
            "From Crossfire Creator",
        ],
    );

    let r = send(
        &app,
        "POST",
        "/api/v1/repositories/crossfire-maps/fetch",
        &[],
        Body::empty(),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{}", r.body);
    assert_eq!(git(&work, &["rev-parse", "HEAD~1"]), upstream_head);
    assert_eq!(
        git(&work, &["log", "-1", "--format=%s"]),
        "From Crossfire Creator"
    );
}
