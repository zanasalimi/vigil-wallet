use std::collections::HashSet;
use std::path::PathBuf;
use std::time::Duration;

use serde::Deserialize;

use crate::burst::BurstConfig;
use crate::error::ConfigError;
use crate::types::ChainId;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChainConfig {
    pub chain_id: ChainId,
    /// Blocks behind the head that a block must be before it is read; the reorg margin.
    pub confirmations: u64,
    /// Seconds between blocks, which turns the burst window and holder age into blocks.
    pub block_time_secs: u64,
    /// Largest `getLogs` span to try first; shrinks on provider rejection.
    pub max_log_range: u64,
    /// Upper bound on blocks read per tick, so catching up cannot starve other chains.
    pub max_blocks_per_tick: u64,
    /// Where to begin on a chain with no stored cursor; default is the confirmed head.
    #[serde(default)]
    pub start_block: Option<u64>,
    /// Endpoint read in place of Alchemy, for a chain whose Alchemy plan cannot serve the
    /// log ranges the watcher needs.
    #[serde(default)]
    pub rpc_url: Option<String>,
    /// Public endpoint used when the primary provider fails.
    #[serde(default)]
    pub fallback_rpc_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BurstSettings {
    /// Distinct victims that make a flag.
    pub min_distinct_holders: usize,
    /// Victims further apart than this do not count together.
    pub window_secs: u64,
    /// Most recipients a single drain pays.
    pub max_recipients: usize,
    /// How long before the window a victim must already have held a whole token.
    pub min_holder_age_secs: u64,
    pub max_tracked_pairs: usize,
}

impl BurstSettings {
    /// The thresholds in blocks, for a chain with the given block time.
    pub fn for_chain(&self, block_time_secs: u64) -> BurstConfig {
        let blocks = |secs: u64| secs.div_ceil(block_time_secs.max(1));
        BurstConfig {
            min_distinct_holders: self.min_distinct_holders,
            window_blocks: blocks(self.window_secs),
            max_recipients: self.max_recipients,
            min_holder_age_blocks: blocks(self.min_holder_age_secs),
            block_time_secs,
            max_tracked_pairs: self.max_tracked_pairs,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WatcherConfig {
    pub chains: Vec<ChainConfig>,
    pub burst: BurstSettings,
    /// At most one wake per this many seconds.
    pub wake_interval_secs: u64,
    pub poll_interval_secs: u64,
    #[serde(default)]
    pub hacked_list_path: Option<PathBuf>,
}

impl WatcherConfig {
    pub fn from_json(bytes: &[u8]) -> Result<Self, ConfigError> {
        let config: Self = serde_json::from_slice(bytes)
            .map_err(|_| ConfigError::Invalid("not valid JSON of the expected shape"))?;
        config.validate()?;
        Ok(config)
    }

    pub fn validate(&self) -> Result<(), ConfigError> {
        if self.chains.is_empty() {
            return Err(ConfigError::Invalid("at least one chain is required"));
        }
        let mut seen = HashSet::new();
        for chain in &self.chains {
            if chain.chain_id == 0 || !seen.insert(chain.chain_id) {
                return Err(ConfigError::Invalid(
                    "chain ids must be non-zero and unique",
                ));
            }
            if chain.max_log_range == 0 || chain.max_blocks_per_tick == 0 {
                return Err(ConfigError::Invalid(
                    "max_log_range and max_blocks_per_tick must be at least 1",
                ));
            }
            if chain.confirmations > 10_000 {
                return Err(ConfigError::Invalid("confirmations is unreasonably large"));
            }
        }
        if self.wake_interval_secs == 0 || self.poll_interval_secs == 0 {
            return Err(ConfigError::Invalid("intervals must be at least 1 second"));
        }
        for chain in &self.chains {
            self.burst.for_chain(chain.block_time_secs).validate()?;
        }
        Ok(())
    }

    pub fn wake_interval(&self) -> Duration {
        Duration::from_secs(self.wake_interval_secs)
    }

    pub fn poll_interval(&self) -> Duration {
        Duration::from_secs(self.poll_interval_secs)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"{
        "chains":[{"chain_id":1,"confirmations":12,"block_time_secs":12,"max_log_range":2000,"max_blocks_per_tick":5000}],
        "burst":{"min_distinct_holders":20,"window_secs":600,"max_recipients":3,"min_holder_age_secs":86400,"max_tracked_pairs":10000},
        "wake_interval_secs":10,
        "poll_interval_secs":4
    }"#;

    #[test]
    fn parses_a_valid_config() {
        let c = WatcherConfig::from_json(GOOD.as_bytes()).unwrap();
        assert_eq!(c.wake_interval(), Duration::from_secs(10));
        assert_eq!(c.chains[0].start_block, None);
    }

    #[test]
    fn rejects_unknown_fields_and_bad_values() {
        assert!(
            WatcherConfig::from_json(
                GOOD.replace("\"chains\"", "\"extra\":1,\"chains\"")
                    .as_bytes()
            )
            .is_err()
        );
        assert!(
            WatcherConfig::from_json(
                GOOD.replace("\"max_log_range\":2000", "\"max_log_range\":0")
                    .as_bytes()
            )
            .is_err()
        );
        assert!(
            WatcherConfig::from_json(GOOD.replace("\"chain_id\":1", "\"chain_id\":0").as_bytes())
                .is_err()
        );
        assert!(
            WatcherConfig::from_json(
                GOOD.replace("\"wake_interval_secs\":10", "\"wake_interval_secs\":0")
                    .as_bytes()
            )
            .is_err()
        );
        assert!(
            WatcherConfig::from_json(
                GOOD.replace("\"min_distinct_holders\":20", "\"min_distinct_holders\":1")
                    .as_bytes()
            )
            .is_err()
        );
        assert!(WatcherConfig::from_json(b"{}").is_err());
    }

    #[test]
    fn the_burst_window_and_holder_age_follow_the_chains_block_time() {
        let c = WatcherConfig::from_json(GOOD.as_bytes()).unwrap();
        let mainnet = c.burst.for_chain(12);
        assert_eq!(
            (mainnet.window_blocks, mainnet.min_holder_age_blocks),
            (50, 7_200)
        );
        let l2 = c.burst.for_chain(2);
        assert_eq!((l2.window_blocks, l2.min_holder_age_blocks), (300, 43_200));
        // A partial block rounds up, so the window is never shorter than configured.
        assert_eq!(c.burst.for_chain(7).window_blocks, 86);
    }

    #[test]
    fn a_zero_block_time_is_refused() {
        let bad = GOOD.replace("\"block_time_secs\":12", "\"block_time_secs\":0");
        assert!(WatcherConfig::from_json(bad.as_bytes()).is_err());
    }
    #[test]
    fn rejects_duplicate_chains() {
        let dup = GOOD.replace(
            "\"max_blocks_per_tick\":5000}]",
            "\"max_blocks_per_tick\":5000},{\"chain_id\":1,\"confirmations\":1,\"block_time_secs\":12,\"max_log_range\":1,\"max_blocks_per_tick\":1}]",
        );
        assert!(WatcherConfig::from_json(dup.as_bytes()).is_err());
    }
}
