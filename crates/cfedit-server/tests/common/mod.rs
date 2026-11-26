//! Helpers shared by the integration tests.
#![allow(dead_code)]

use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use std::path::Path;
use std::process::Command;
use tower::ServiceExt;

pub fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args([
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

pub fn commit_file(repo: &Path, rel: &str, content: &str, message: &str) -> String {
    let path = repo.join(rel);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, content).unwrap();
    git(repo, &["add", "--", rel]);
    git(repo, &["commit", "-q", "-m", message]);
    git(repo, &["rev-parse", "HEAD"])
}

/// An app in single-user mode: requests act as the built-in administrator.
pub async fn app_for(data: &Path, repos_toml: &str) -> axum::Router {
    app_with(data, &format!("single_user = true\n{repos_toml}")).await
}

/// An app with accounts; `extra` is more configuration (repositories).
pub async fn app_with(data: &Path, extra: &str) -> axum::Router {
    let toml = format!("data_dir = {:?}\n{extra}", data.display().to_string());
    let config = cfedit_server::config::Config::from_toml(&toml).unwrap();
    cfedit_server::app(&config).await.unwrap()
}

pub struct Reply {
    pub status: StatusCode,
    pub body: String,
}

impl Reply {
    pub fn json(&self) -> serde_json::Value {
        serde_json::from_str(&self.body).unwrap_or_else(|e| panic!("{e}: {}", self.body))
    }
}

pub async fn send(
    app: &axum::Router,
    method: &str,
    uri: &str,
    headers: &[(&str, &str)],
    body: impl Into<Body>,
) -> Reply {
    let mut req = Request::builder().method(method).uri(uri);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let res = app
        .clone()
        .oneshot(req.body(body.into()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    Reply {
        status,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

pub async fn get(app: &axum::Router, uri: &str) -> Reply {
    send(app, "GET", uri, &[], Body::empty()).await
}

pub async fn post_json(app: &axum::Router, uri: &str, json: serde_json::Value) -> Reply {
    send(
        app,
        "POST",
        uri,
        &[("content-type", "application/json")],
        json.to_string(),
    )
    .await
}
