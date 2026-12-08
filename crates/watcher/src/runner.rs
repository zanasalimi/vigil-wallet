//! Runs the watcher from its environment: Alchemy with public fallbacks when a key is set,
//! recorded fixtures otherwise. The caller chooses where flags are stored, so this crate
//! needs no database and the binary that has one can pass it in.

use std::path::PathBuf;

use crate::config::WatcherConfig;
use crate::error::{ConfigError, SourceError, WakeError};
use crate::fixture::FixtureSource;
use crate::ingest::Watcher;
use crate::provider::{AlloyChainSource, RetryPolicy, alchemy_url};
use crate::source::FallbackSource;
use crate::store::FlagStore;
use crate::wake::WakeSink;
use anyhow::{Context, bail};
use url::Url;

/// Wake for runs with no push service, such as fixture runs and local experiments.
pub struct LogWake;

impl WakeSink for LogWake {
    async fn wake(&self) -> Result<(), WakeError> {
        tracing::info!("wake");
        Ok(())
    }
}

/// A fixed description of why `run` failed. The error chain is not logged: a rejected
/// endpoint or a malformed file can repeat the URL it came from, and with it the API key.
#[must_use]
pub fn failure_kind(error: &anyhow::Error) -> &'static str {
    if error.downcast_ref::<ConfigError>().is_some() {
        "the watcher configuration is invalid"
    } else if error.downcast_ref::<SourceError>().is_some() {
        "the fixture file is invalid"
    } else if error.downcast_ref::<std::io::Error>().is_some() {
        "a watcher file could not be read"
    } else {
        "the watcher could not start"
    }
}

fn read_env_path(name: &str) -> anyhow::Result<PathBuf> {
    std::env::var_os(name)
        .map(PathBuf::from)
        .with_context(|| format!("{name} is not set"))
}

/// Reads `VIGIL_WATCHER_CONFIG` and runs until Ctrl-C, keeping flags in `store` and sending `wake` when new ones appear.
///
/// # Errors
///
/// A missing or invalid configuration, endpoint or fixture file.
pub async fn run<T: FlagStore, W: WakeSink>(store: T, wake: W) -> anyhow::Result<()> {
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
            Watcher::new(&config, source, store, wake)?
                .run(shutdown)
                .await;
        }
        _ => {
            tracing::warn!("ALCHEMY_API_KEY is not set, running on recorded fixtures");
            let fixture = std::fs::read(read_env_path("VIGIL_WATCHER_FIXTURE")?)
                .context("reading the fixture file")?;
            let source = FixtureSource::from_json(&fixture)?;
            Watcher::new(&config, source, store, wake)?
                .run(shutdown)
                .await;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failure_is_named_by_kind_and_never_by_its_text() {
        let leaky = anyhow::Error::msg("https://eth-mainnet.g.alchemy.com/v2/SECRETKEY refused")
            .context("chain 1 has no Alchemy endpoint");
        let kind = failure_kind(&leaky);
        assert_eq!(kind, "the watcher could not start");
        assert!(!kind.contains("SECRETKEY"));

        let config = anyhow::Error::from(ConfigError::Invalid("at least one chain is required"))
            .context("reading the configuration");
        assert_eq!(
            failure_kind(&config),
            "the watcher configuration is invalid"
        );
        let fixture = anyhow::Error::from(SourceError::Malformed);
        assert_eq!(failure_kind(&fixture), "the fixture file is invalid");
        let file = anyhow::Error::from(std::io::Error::other("x")).context("reading");
        assert_eq!(failure_kind(&file), "a watcher file could not be read");
    }
}
