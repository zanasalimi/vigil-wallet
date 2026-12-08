//! Runs the watcher against Alchemy (with public fallbacks) or, without a key, recorded fixtures.
//!
//! Flags are kept in memory here; the API binary wires the Postgres store.

use std::path::PathBuf;

use anyhow::{Context, bail};
use url::Url;
use vigil_watcher::config::WatcherConfig;
use vigil_watcher::error::WakeError;
use vigil_watcher::fixture::FixtureSource;
use vigil_watcher::ingest::Watcher;
use vigil_watcher::provider::{AlloyChainSource, RetryPolicy, alchemy_url};
use vigil_watcher::source::FallbackSource;
use vigil_watcher::store::MemoryStore;
use vigil_watcher::wake::WakeSink;

/// Stands in for the push broadcast until the API crate supplies one.
struct LogWake;

impl WakeSink for LogWake {
    async fn wake(&self) -> Result<(), WakeError> {
        tracing::info!("wake");
        Ok(())
    }
}

fn read_env_path(name: &str) -> anyhow::Result<PathBuf> {
    std::env::var_os(name)
        .map(PathBuf::from)
        .with_context(|| format!("{name} is not set"))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .with_ansi(false)
        .init();

    let config_bytes = std::fs::read(read_env_path("VIGIL_WATCHER_CONFIG")?)
        .context("reading the configuration file")?;
    let config = WatcherConfig::from_json(&config_bytes)?;
    let shutdown = async {
        // Failing to listen for the signal must not stop the watcher; it then runs until killed.
        if tokio::signal::ctrl_c().await.is_err() {
            std::future::pending::<()>().await;
        }
    };

    match std::env::var("ALCHEMY_API_KEY") {
        Ok(key) if !key.is_empty() => {
            let mut primary = Vec::new();
            let mut fallback = Vec::new();
            for chain in &config.chains {
                let url = alchemy_url(chain.chain_id, &key).with_context(|| {
                    format!(
                        "chain {} has no Alchemy endpoint or the key is malformed",
                        chain.chain_id
                    )
                })?;
                primary.push((chain.chain_id, url));
                if let Some(raw) = &chain.fallback_rpc_url {
                    let url = Url::parse(raw).context("fallback_rpc_url is not a URL")?;
                    if url.scheme() != "https" {
                        bail!(
                            "fallback_rpc_url for chain {} must be https",
                            chain.chain_id
                        );
                    }
                    fallback.push((chain.chain_id, url));
                }
            }
            let source = FallbackSource::new(
                AlloyChainSource::new(primary, RetryPolicy::default()),
                AlloyChainSource::new(fallback, RetryPolicy::default()),
            );
            Watcher::new(&config, source, MemoryStore::new(), LogWake)?
                .run(shutdown)
                .await;
        }
        _ => {
            tracing::warn!("ALCHEMY_API_KEY is not set, running on recorded fixtures");
            let fixture = std::fs::read(read_env_path("VIGIL_WATCHER_FIXTURE")?)
                .context("reading the fixture file")?;
            let source = FixtureSource::from_json(&fixture)?;
            Watcher::new(&config, source, MemoryStore::new(), LogWake)?
                .run(shutdown)
                .await;
        }
    }
    Ok(())
}
