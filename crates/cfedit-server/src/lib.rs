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
pub mod dialogues;
pub mod exits;
pub mod impact;
pub mod metrics;
pub mod notify;
pub mod objects;
pub mod oidc;
pub mod passkey;
pub mod paths;
pub mod problems;
pub mod quests;
pub mod repo;
pub mod requests;
pub mod settings;
pub mod store;
pub mod sync;
pub mod tokens;
pub mod validate;
pub mod webhook;

use axum::Router;
use std::sync::Arc;
use tower_http::compression::CompressionLayer;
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
        .map(|mut r| {
            r.identity = repo::Identity {
                name: config.git.name.clone(),
                email: config.git.email.clone(),
            };
            r
        })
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
    // Deleted editor objects can be restored for a day, then go for good;
    // blobs nothing refers to any more go too.
    {
        let pool = store.pool.clone();
        let store_gc = store.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600));
            loop {
                tick.tick().await;
                if let Err(e) = requests::purge_copy_scans(&pool).await {
                    tracing::warn!("deleting old impact scans of copies: {e}");
                }
                match notify::purge(&pool).await {
                    Ok(0) => {}
                    Ok(n) => tracing::info!("deleted {n} old notification(s)"),
                    Err(e) => tracing::warn!("deleting old notifications: {e}"),
                }
                match objects::purge_deleted(&pool).await {
                    Ok(0) => {}
                    Ok(n) => tracing::info!("purged {n} deleted editor object(s)"),
                    Err(e) => tracing::warn!("purging deleted editor objects: {e}"),
                }
                // Blobs of committed and discarded copies.
                match store_gc
                    .collect_garbage(std::time::Duration::from_secs(3600))
                    .await
                {
                    Ok(0) => {}
                    Ok(n) => tracing::info!("removed {n} unused blob(s)"),
                    Err(e) => tracing::warn!("removing unused blobs: {e}"),
                }
            }
        });
    }
    let base = config.base_url();
    let base = base.as_str();
    if !config.single_user {
        auth::bootstrap(&store.pool, base).await?;
    }
    if let Some(mail) = &config.mail {
        notify::spawn_mailer(store.pool.clone(), mail.clone(), base.to_string());
    }
    let state = Arc::new(api::AppState {
        repositories,
        scan_sources: config.scan_sources.clone(),
        mail: config.mail.is_some(),
        sync: Default::default(),
        arch_index: Default::default(),
        quest_index: Default::default(),
        quest_refs: Default::default(),
        anim_refs: Default::default(),
        dialogue_refs: Default::default(),
        store,
        metrics: Default::default(),
        single_user: config.single_user,
        secure_cookies: config.secure_cookies,
        base_path: config.base_path(),
        base_url: base.to_string(),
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
    // gzip or brotli, as the client asks: the impact check's lists, the
    // arch index and the web client's files shrink to a fraction. Images
    // (already compressed), exports (already gzip) and small responses
    // are sent as they are.
    use tower_http::compression::predicate::{DefaultPredicate, NotForContentType, Predicate};
    let worth_it = DefaultPredicate::new().and(NotForContentType::const_new("application/gzip"));
    Ok(app
        .layer(CompressionLayer::new().compress_when(worth_it))
        .layer(TraceLayer::new_for_http()))
}
