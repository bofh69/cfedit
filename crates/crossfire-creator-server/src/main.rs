use anyhow::Context;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let path = std::env::args()
        .nth(1)
        .or_else(|| std::env::var("CROSSFIRE_CREATOR_CONFIG").ok())
        .unwrap_or_else(|| "crossfire-creator.toml".to_string());
    let text = std::fs::read_to_string(&path).with_context(|| format!("reading {path}"))?;
    let config = crossfire_creator_server::config::Config::from_toml(&text)
        .with_context(|| format!("parsing {path}"))?;

    let listener = tokio::net::TcpListener::bind(&config.listen)
        .await
        .with_context(|| format!("listening on {}", config.listen))?;
    tracing::info!("crossfire-creator-server listening on {}", config.listen);
    let app = crossfire_creator_server::app(&config)
        .await
        .context("starting CF Creator")?;
    axum::serve(listener, app).await?;
    Ok(())
}
