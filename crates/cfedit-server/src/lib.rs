//! cfedit server library: configuration, git access and the HTTP API.

pub mod api;
pub mod archindex;
pub mod config;
pub mod paths;
pub mod repo;

use axum::Router;
use std::sync::Arc;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

/// Builds the whole application: the API under `/api/v1` and, when
/// configured, the web client with `index.html` as the fallback.
pub fn app(config: &config::Config) -> Router {
    let state = Arc::new(api::AppState {
        repositories: config
            .repositories
            .iter()
            .cloned()
            .map(repo::Repository::from)
            .collect(),
        arch_index: Default::default(),
    });
    let mut app = Router::new().nest("/api/v1", api::router(state));
    if let Some(dir) = &config.web_dir {
        let index = ServeFile::new(dir.join("index.html"));
        app = app.fallback_service(ServeDir::new(dir).not_found_service(index));
    }
    app.layer(TraceLayer::new_for_http())
}
