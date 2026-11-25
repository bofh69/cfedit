//! cfedit server library: configuration, git access and the HTTP API.

pub mod api;
pub mod archindex;
pub mod config;
pub mod copies;
pub mod metrics;
pub mod objects;
pub mod paths;
pub mod repo;
pub mod store;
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
    let state = Arc::new(api::AppState {
        repositories,
        arch_index: Default::default(),
        store,
        metrics: Default::default(),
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
