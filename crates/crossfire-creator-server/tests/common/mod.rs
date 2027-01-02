//! Helpers shared by the integration tests.
#![allow(dead_code)]

use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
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
    let config = crossfire_creator_server::config::Config::from_toml(&toml).unwrap();
    crossfire_creator_server::app(&config).await.unwrap()
}

pub struct Reply {
    pub status: StatusCode,
    /// The `WWW-Authenticate` header, if any.
    pub www_authenticate: Option<String>,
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
    let www_authenticate = res
        .headers()
        .get("www-authenticate")
        .map(|v| v.to_str().unwrap().to_string());
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    Reply {
        status,
        www_authenticate,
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

/// A signed-in browser: its session cookie and CSRF token.
#[derive(Debug)]
pub struct Session {
    pub cookie: String,
    pub csrf: String,
}

impl Session {
    pub async fn get(&self, app: &axum::Router, uri: &str) -> Reply {
        send(app, "GET", uri, &[("cookie", &self.cookie)], Body::empty()).await
    }

    pub async fn send(&self, app: &axum::Router, method: &str, uri: &str, body: Value) -> Reply {
        send(
            app,
            method,
            uri,
            &[
                ("cookie", &self.cookie),
                ("x-csrf-token", &self.csrf),
                ("content-type", "application/json"),
            ],
            body.to_string(),
        )
        .await
    }

    pub async fn post(&self, app: &axum::Router, uri: &str, body: Value) -> Reply {
        self.send(app, "POST", uri, body).await
    }
}

/// Reads the session from a sign-in reply.
pub async fn session_from(app: &axum::Router, uri: &str, body: Value) -> (Reply, Option<Session>) {
    let req = axum::http::Request::post(uri)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let www_authenticate = res
        .headers()
        .get("www-authenticate")
        .map(|v| v.to_str().unwrap().to_string());
    let cookie = res
        .headers()
        .get("set-cookie")
        .map(|v| v.to_str().unwrap().split(';').next().unwrap().to_string());
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let reply = Reply {
        status,
        www_authenticate,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    };
    let session = cookie
        .filter(|_| status.is_success())
        .map(|cookie| Session {
            cookie,
            csrf: reply.json()["csrf"].as_str().unwrap().to_string(),
        });
    (reply, session)
}

pub async fn login(app: &axum::Router, name: &str, password: &str) -> Session {
    let (r, s) = session_from(
        app,
        "/api/v1/auth/login",
        json!({ "name": name, "password": password }),
    )
    .await;
    s.unwrap_or_else(|| panic!("login {name}: {} {}", r.status, r.body))
}
