//! cfedit server library: configuration, git access and the HTTP API.

pub mod access;
pub mod admin;
pub mod anims;
pub mod api;
pub mod archindex;
pub mod audit;
pub mod auth;
pub mod config;
pub mod copies;
pub mod metrics;
pub mod objects;
pub mod oidc;
pub mod passkey;
pub mod paths;
pub mod quests;
pub mod repo;
pub mod store;
pub mod tokens;
pub mod validate;
pub mod webhook;

use axum::Router;
use std::sync::Arc;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

/// Builds the whole application: the API under `/api/v1` and, when
/// configured, the web client with `index.html` as the fallback. Opens the
/// data store and starts periodic fetches for repositories that ask for them.
pub async fn app(config: &config::Config) -> anyhow::Result<Router> {
    let store = store::Store::open(&config.data_dir).await?;
    let repositories: Vec<repo::Repository> = config
        .repositories
        .iter()
        .cloned()
        .map(repo::Repository::from)
        .collect();
    for r in &repositories {
        if let Some(secs) = r.fetch_interval {
            let r = r.clone();
            tokio::spawn(async move {
                let mut tick = tokio::time::interval(std::time::Duration::from_secs(secs));
                loop {
                    tick.tick().await;
                    if let Err(e) = r.update(std::time::Duration::ZERO).await {
                        tracing::warn!("{}: periodic update failed: {e:?}", r.name);
                    }
                }
            });
        }
    }
    // Deleted editor objects can be restored for a day, then go for good.
    {
        let pool = store.pool.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600));
            loop {
                tick.tick().await;
                match objects::purge_deleted(&pool).await {
                    Ok(0) => {}
                    Ok(n) => tracing::info!("purged {n} deleted editor object(s)"),
                    Err(e) => tracing::warn!("purging deleted editor objects: {e}"),
                }
            }
        });
    }
    let base = config
        .public_url
        .clone()
        .unwrap_or_else(|| format!("http://{}", config.listen));
    let base = base.trim_end_matches('/');
    if !config.single_user {
        auth::bootstrap(&store.pool, base).await?;
    }
    let state = Arc::new(api::AppState {
        repositories,
        arch_index: Default::default(),
        quest_index: Default::default(),
        quest_refs: Default::default(),
        anim_refs: Default::default(),
        store,
        metrics: Default::default(),
        single_user: config.single_user,
        secure_cookies: config.secure_cookies,
        login_failures: Default::default(),
        passkeys: passkey::Passkeys::new(base),
        oidc: oidc::Oidc::new(
            if config.single_user {
                &[]
            } else {
                &config.oidc
            },
            base,
        ),
    });
    let mut app = Router::new().nest("/api/v1", api::router(state.clone()));
    if config.metrics {
        app = app.route(
            "/metrics",
            axum::routing::get(move || async move { metrics::render(&state).await }),
        );
    }
    if let Some(dir) = &config.web_dir {
        let index = ServeFile::new(dir.join("index.html"));
        app = app.fallback_service(ServeDir::new(dir).not_found_service(index));
    }
    Ok(app.layer(TraceLayer::new_for_http()))
}
