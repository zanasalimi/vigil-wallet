//! A recorded chain for tests and fixture mode: canned head, logs and call results, and
//! simulator fixtures as pinned state.

use std::collections::HashMap;

use alloy_primitives::{Address, Bytes};
use vigil_simulator::Fixture;

use super::{BoxFuture, Chain, ChainError, ChainLog, LogFilter, PinnedState};

#[derive(Debug, Clone, Default)]
pub struct FixtureChain {
    heads: HashMap<u64, u64>,
    logs: HashMap<u64, Vec<ChainLog>>,
    calls: HashMap<(u64, Address, Bytes), Bytes>,
    states: HashMap<u64, Fixture>,
    /// Chains whose reads fail as an unreachable node would.
    down: Vec<u64>,
}

impl FixtureChain {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_head(mut self, chain_id: u64, head: u64) -> Self {
        self.heads.insert(chain_id, head);
        self
    }

    #[must_use]
    pub fn with_logs(mut self, chain_id: u64, logs: Vec<ChainLog>) -> Self {
        self.logs.insert(chain_id, logs);
        self
    }

    #[must_use]
    pub fn with_call(mut self, chain_id: u64, to: Address, data: Bytes, result: Bytes) -> Self {
        self.calls.insert((chain_id, to, data), result);
        self
    }

    #[must_use]
    pub fn with_state(mut self, chain_id: u64, state: Fixture) -> Self {
        self.states.insert(chain_id, state);
        self
    }

    #[must_use]
    pub fn down(mut self, chain_id: u64) -> Self {
        self.down.push(chain_id);
        self
    }

    fn check(&self, chain_id: u64) -> Result<(), ChainError> {
        if self.down.contains(&chain_id) {
            Err(ChainError::Unavailable)
        } else {
            Ok(())
        }
    }
}

impl Chain for FixtureChain {
    fn head(&self, chain_id: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            self.heads
                .get(&chain_id)
                .copied()
                .ok_or(ChainError::UnsupportedChain)
        })
    }

    fn logs(
        &self,
        chain_id: u64,
        filter: LogFilter,
    ) -> BoxFuture<'_, Result<Vec<ChainLog>, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            let all = self
                .logs
                .get(&chain_id)
                .map(Vec::as_slice)
                .unwrap_or_default();
            Ok(all
                .iter()
                .filter(|log| {
                    (filter.from_block..=filter.to_block).contains(&log.block_number)
                        && (filter.addresses.is_empty() || filter.addresses.contains(&log.address))
                        && log.topics.first().is_some_and(|topic| {
                            filter.topic0.is_empty() || filter.topic0.contains(topic)
                        })
                        && filter
                            .topic1
                            .is_none_or(|owner| log.topics.get(1) == Some(&owner))
                })
                .cloned()
                .collect())
        })
    }

    fn call(
        &self,
        chain_id: u64,
        to: Address,
        data: Bytes,
        _block: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            self.calls
                .get(&(chain_id, to, data))
                .cloned()
                .ok_or(ChainError::Rejected)
        })
    }

    fn pin(&self, chain_id: u64) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            let state = self
                .states
                .get(&chain_id)
                .ok_or(ChainError::UnsupportedChain)?;
            Ok(Box::new(state.clone()) as PinnedState)
        })
    }
}
