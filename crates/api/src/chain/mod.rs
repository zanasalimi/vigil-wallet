//! Read access to the chains the API serves: the head, logs, calls and a block-pinned view of
//! state for simulation. The API depends on this trait, not on a provider, so tests and fixture
//! mode run without a network.

mod fixture;
mod rpc;

use std::future::Future;
use std::pin::Pin;

use alloy_primitives::{Address, B256, Bytes};
use vigil_simulator::{StateSource, Transaction};

pub use fixture::FixtureChain;
pub use rpc::{RpcChain, RpcSettings};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Seconds between blocks, rounded up to whole seconds. A simulation runs one block after the
/// head and again fifty blocks on, so contracts that branch on the clock see a later time.
#[must_use]
pub const fn block_time_secs(chain_id: u64) -> u64 {
    match chain_id {
        1 | 11_155_111 => 12,
        42_161 | 421_614 => 1,
        _ => 2,
    }
}

/// How old a head may be before nothing is simulated or judged against it: six block times,
/// and never less than a minute, which rides out a slow block without trusting a node that is
/// serving a snapshot.
#[must_use]
pub const fn max_head_age_secs(chain_id: u64) -> u64 {
    let six_blocks = 6 * block_time_secs(chain_id);
    if six_blocks < 60 { 60 } else { six_blocks }
}

/// Whether a head stamped `head_time` is recent enough at `now`. A head from the future is
/// as suspect as an old one, within the same bound.
#[must_use]
pub fn head_is_fresh(chain_id: u64, head_time: u64, now: u64) -> bool {
    now.abs_diff(head_time) <= max_head_age_secs(chain_id)
}

/// Testnets first, then mainnets, in the order of the contract's table.
pub const SUPPORTED_CHAINS: [u64; 10] = [
    11_155_111, 84_532, 421_614, 11_155_420, 80_002, 1, 8_453, 42_161, 10, 137,
];

/// Whether the chain is one of the test networks, which are listed first.
#[must_use]
pub fn is_testnet(chain_id: u64) -> bool {
    SUPPORTED_CHAINS
        .iter()
        .take(TESTNET_COUNT)
        .any(|id| *id == chain_id)
}

const TESTNET_COUNT: usize = 5;

#[must_use]
pub fn is_supported(chain_id: u64) -> bool {
    SUPPORTED_CHAINS.contains(&chain_id)
}

/// Failures of a chain read. None carries provider text, which can repeat the endpoint URL
/// and with it the API key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ChainError {
    #[error("the chain is not configured")]
    UnsupportedChain,
    #[error("the node could not be reached in time")]
    Unavailable,
    #[error("the node returned data that does not parse")]
    Malformed,
    #[error("the log range or result set is over the node's limit")]
    RangeTooLarge,
    #[error("the node refused the request")]
    Rejected,
}

/// Far beyond any real chain and low enough that arithmetic on block numbers cannot overflow.
const MAX_BLOCK_NUMBER: u64 = u64::MAX / 64;

/// A node's block number, refused when no chain could have reached it.
fn plausible_block(number: u64) -> Result<u64, ChainError> {
    (number <= MAX_BLOCK_NUMBER)
        .then_some(number)
        .ok_or(ChainError::Malformed)
}

/// An `eth_getLogs` filter: a block range, optional emitters, any of `topic0`, and the value
/// the second topic must have.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogFilter {
    pub from_block: u64,
    pub to_block: u64,
    pub addresses: Vec<Address>,
    pub topic0: Vec<B256>,
    pub topic1: Option<B256>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChainLog {
    pub address: Address,
    pub topics: Vec<B256>,
    pub data: Bytes,
    pub block_number: u64,
    pub tx_hash: B256,
    pub log_index: u64,
}

/// State at one block, readable synchronously because the simulator is. Reads must be made
/// from a blocking thread.
pub type PinnedState = Box<dyn StateSource + Send + Sync>;

pub trait Chain: Send + Sync {
    fn head(&self, chain_id: u64) -> BoxFuture<'_, Result<u64, ChainError>>;

    /// Logs in block order. Fails with `RangeTooLarge` rather than truncating.
    fn logs(
        &self,
        chain_id: u64,
        filter: LogFilter,
    ) -> BoxFuture<'_, Result<Vec<ChainLog>, ChainError>>;

    /// A read-only call executed at block `block`.
    fn call(
        &self,
        chain_id: u64,
        to: Address,
        data: Bytes,
        block: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>>;

    /// The code of an account at block `block`; empty for a wallet or an account that did not
    /// exist yet.
    fn code(
        &self,
        chain_id: u64,
        address: Address,
        block: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>>;

    /// One storage word at block `block`.
    fn storage(
        &self,
        chain_id: u64,
        address: Address,
        slot: B256,
        block: u64,
    ) -> BoxFuture<'_, Result<B256, ChainError>>;

    /// Unix seconds of block `block`.
    fn block_time(&self, chain_id: u64, block: u64) -> BoxFuture<'_, Result<u64, ChainError>>;

    /// The sender of a mined transaction; `None` when the chain has no such transaction.
    fn transaction_sender(
        &self,
        chain_id: u64,
        hash: B256,
    ) -> BoxFuture<'_, Result<Option<Address>, ChainError>>;

    /// Fixes the latest block once, so every read of one simulation sees the same state.
    fn pin(&self, chain_id: u64) -> BoxFuture<'_, Result<PinnedState, ChainError>>;

    /// `pin` for a simulation of `transaction`: a backend that can tell what the transaction
    /// will read fetches it all at once first, so the simulation does not wait on one read
    /// after another. Pins as usual otherwise.
    fn pin_for(
        &self,
        chain_id: u64,
        _transaction: &Transaction,
    ) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
        self.pin(chain_id)
    }
}

/// The chain backend when no provider key is configured: every read is unavailable, which the
/// endpoints report as such rather than as an answer.
#[derive(Debug, Default, Clone, Copy)]
pub struct NoChain;

impl Chain for NoChain {
    fn head(&self, _: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }

    fn logs(&self, _: u64, _: LogFilter) -> BoxFuture<'_, Result<Vec<ChainLog>, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }

    fn call(
        &self,
        _: u64,
        _: Address,
        _: Bytes,
        _: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }

    fn code(&self, _: u64, _: Address, _: u64) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }

    fn storage(
        &self,
        _: u64,
        _: Address,
        _: B256,
        _: u64,
    ) -> BoxFuture<'_, Result<B256, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }

    fn block_time(&self, _: u64, _: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }

    fn transaction_sender(
        &self,
        _: u64,
        _: B256,
    ) -> BoxFuture<'_, Result<Option<Address>, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }

    fn pin(&self, _: u64) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
        Box::pin(async { Err(ChainError::Unavailable) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_800_000_000;

    #[test]
    fn a_head_may_be_a_minute_or_six_block_times_old_whichever_is_longer() {
        assert_eq!(max_head_age_secs(1), 72);
        assert_eq!(max_head_age_secs(11_155_111), 72);
        assert_eq!(max_head_age_secs(42_161), 60);
        assert_eq!(max_head_age_secs(421_614), 60);
        assert_eq!(max_head_age_secs(8_453), 60);
        assert_eq!(max_head_age_secs(137), 60);
        assert_eq!(max_head_age_secs(0), 60);
    }

    #[test]
    fn the_age_limit_is_inclusive_on_both_sides_of_now() {
        for chain_id in [1, 42_161, 8_453, 137] {
            let limit = max_head_age_secs(chain_id);
            assert!(head_is_fresh(chain_id, NOW, NOW));
            assert!(head_is_fresh(chain_id, NOW - limit, NOW), "{chain_id}");
            assert!(!head_is_fresh(chain_id, NOW - limit - 1, NOW), "{chain_id}");
            assert!(head_is_fresh(chain_id, NOW + limit, NOW), "{chain_id}");
            assert!(!head_is_fresh(chain_id, NOW + limit + 1, NOW), "{chain_id}");
        }
    }

    #[test]
    fn the_extremes_of_time_are_not_fresh_and_do_not_overflow() {
        assert!(!head_is_fresh(1, 0, u64::MAX));
        assert!(!head_is_fresh(1, u64::MAX, 0));
        assert!(!head_is_fresh(1, 0, NOW));
        assert!(head_is_fresh(1, u64::MAX, u64::MAX));
    }

    #[test]
    fn the_supported_list_is_the_contracts_table() {
        for id in [
            11_155_111, 84_532, 421_614, 11_155_420, 80_002, 1, 8_453, 42_161, 10, 137,
        ] {
            assert!(is_supported(id));
        }
        for id in [0, 5, 56, 43_114, 324] {
            assert!(!is_supported(id));
        }
    }

    #[test]
    fn the_five_test_networks_are_the_testnets() {
        for id in [11_155_111, 84_532, 421_614, 11_155_420, 80_002] {
            assert!(is_testnet(id), "{id}");
        }
        for id in [1, 8_453, 42_161, 10, 137, 0] {
            assert!(!is_testnet(id), "{id}");
        }
    }
}
