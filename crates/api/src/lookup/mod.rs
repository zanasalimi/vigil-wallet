//! What the server can read about one address: its code, its age, whether its source is
//! verified, whether it is a proxy, and what the shared lists say about it.
//!
//! Chain reads that fail make the whole lookup fail, because nothing useful can be said. A
//! failed age or source read leaves that fact unknown, which the risk rules report as an
//! incomplete check and never as safe.

mod sourcify;

use std::sync::Arc;
use std::time::Duration;

use alloy_primitives::{Address, B256, b256};
use vigil_risk::facts::{AccountKind, HackFlag, HackFlagKind, Observed, Verification};
use vigil_risk::tokens::TokenLists;

pub use sourcify::{FixtureSourcify, HttpSourcify, Sourcify, SourcifyError};

use crate::chain::{Chain, ChainError};
use crate::store::{SourceMatch, Store};

/// `bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1)`.
const EIP1967_IMPLEMENTATION_SLOT: B256 =
    b256!("360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc");
/// A found source stays good this long; contracts rarely lose it.
const VERIFIED_TTL_SECS: u64 = 24 * 60 * 60;
/// An unverified contract may be verified at any time, so that answer expires sooner.
const UNVERIFIED_TTL_SECS: u64 = 60 * 60;
/// Deployed code is searched for by bisection; one search is about 25 reads.
const FIRST_SEEN_BUDGET: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum LookupError {
    #[error("a chain or database read failed")]
    Unavailable,
}

impl From<ChainError> for LookupError {
    fn from(_: ChainError) -> Self {
        Self::Unavailable
    }
}

/// Everything read about one address, before any judgement.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Read {
    pub observed: Observed,
    pub source: Option<SourceMatch>,
    pub implementation: Option<Address>,
    /// Unix seconds of the oldest upstream read behind the facts.
    pub checked_at: u64,
}

#[derive(Clone)]
pub struct Lookup {
    sourcify: Arc<dyn Sourcify>,
    tokens: Arc<TokenLists>,
}

impl Lookup {
    #[must_use]
    pub fn new(sourcify: Arc<dyn Sourcify>, tokens: TokenLists) -> Self {
        Self {
            sourcify,
            tokens: Arc::new(tokens),
        }
    }

    /// The reviewed token list this lookup judges tokens against.
    #[must_use]
    pub fn tokens(&self) -> &TokenLists {
        &self.tokens
    }

    /// Reads `address` as of block `head`, which has timestamp `now`-ish; `now` is the clock
    /// the age is measured against.
    ///
    /// # Errors
    ///
    /// `Unavailable` when the code, the implementation slot or the flags cannot be read.
    pub async fn read(
        &self,
        chain: &dyn Chain,
        store: &Store,
        chain_id: u64,
        address: Address,
        head: u64,
        now: u64,
    ) -> Result<Read, LookupError> {
        let code = chain.code(chain_id, address, head).await?;
        let mut observed = Observed::nothing();
        observed.token = self.tokens.get(chain_id, address).cloned();
        observed.flags = store
            .flags_for(chain_id, address)
            .await
            .map_err(|_| LookupError::Unavailable)?;
        // The address list is the watcher's hacked-list flags; the rules score it as phishing.
        let listed = observed
            .flags
            .iter()
            .any(|flag| flag.kind == HackFlagKind::HackedList);
        observed.phishing_listed = listed;
        observed
            .flags
            .retain(|flag: &HackFlag| flag.kind != HackFlagKind::HackedList);
        // A delegated account is still an externally owned one: its key, not deployed code,
        // authorises it, and it has no deployment age to speak of.
        if code.is_empty() || is_delegation(&code) {
            observed.kind = AccountKind::Eoa;
            return Ok(Read {
                observed,
                source: None,
                implementation: None,
                checked_at: now,
            });
        }
        observed.kind = AccountKind::Contract;
        let implementation = self.implementation(chain, chain_id, address, head).await?;
        observed.upgradeable = implementation.is_some();

        let cached = store.contract_risk(chain_id, address).await.ok().flatten();
        let cached_block = cached.and_then(|row| row.first_seen_block);
        let first_block = match cached_block {
            Some(block) => Some(block),
            None => tokio::time::timeout(
                FIRST_SEEN_BUDGET,
                first_block_with_code(chain, chain_id, address, head),
            )
            .await
            .ok()
            .and_then(Result::ok)
            .flatten(),
        };
        observed.first_seen_at = match first_block {
            Some(block) => chain.block_time(chain_id, block).await.ok(),
            None => None,
        };

        let fresh_source = cached.and_then(|row| {
            let ttl = match row.source {
                Some(SourceMatch::None) => UNVERIFIED_TTL_SECS,
                Some(_) => VERIFIED_TTL_SECS,
                None => return None,
            };
            (now.saturating_sub(row.source_checked_at) < ttl)
                .then_some((row.source?, row.source_checked_at))
        });
        let (source, checked_at) = match fresh_source {
            Some((source, at)) => (Some(source), at),
            None => (self.sourcify.status(chain_id, address).await.ok(), now),
        };
        observed.verification = match source {
            Some(SourceMatch::Full | SourceMatch::Partial) => Verification::Verified,
            Some(SourceMatch::None) => Verification::Unverified,
            None => Verification::Unknown,
        };
        // A failed write only costs the next caller the same reads.
        let _ = store
            .save_contract_risk(
                chain_id,
                address,
                first_block.filter(|_| cached_block.is_none()),
                source.filter(|_| fresh_source.is_none()),
                now,
            )
            .await;
        Ok(Read {
            observed,
            source,
            implementation,
            checked_at,
        })
    }

    async fn implementation(
        &self,
        chain: &dyn Chain,
        chain_id: u64,
        address: Address,
        head: u64,
    ) -> Result<Option<Address>, LookupError> {
        let word = chain
            .storage(chain_id, address, EIP1967_IMPLEMENTATION_SLOT, head)
            .await?;
        // An address word has twelve zero bytes in front; anything else is not an address.
        let (padding, tail) = word.0.split_at(12);
        Ok(
            (padding.iter().all(|b| *b == 0) && tail.iter().any(|b| *b != 0))
                .then(|| Address::from_slice(tail)),
        )
    }
}

/// EIP-7702 delegation designator: an EOA that points at code, not a contract.
const DELEGATION_PREFIX: [u8; 3] = [0xef, 0x01, 0x00];
/// Blocks between the found block and head that must still hold code before the age is
/// believed; the search itself cannot see a gap between its probes.
const CONFIRM_POINTS: u64 = 4;

fn is_delegation(code: &[u8]) -> bool {
    code.starts_with(&DELEGATION_PREFIX) && code.len() == DELEGATION_PREFIX.len() + 20
}

async fn has_contract_code(
    chain: &dyn Chain,
    chain_id: u64,
    address: Address,
    block: u64,
) -> Result<bool, ChainError> {
    let code = chain.code(chain_id, address, block).await?;
    Ok(!code.is_empty() && !is_delegation(&code))
}

/// The first block at which `address` has code, by bisection, or `None` when the history is
/// not trustworthy. "Has code" is not monotone: a contract that self-destructed and was
/// redeployed, or an account that was delegated, can have code, lose it and have it again, and
/// bisection may then land on an earlier stretch than the live deployment, making a fresh
/// contract look established. So the found block is accepted only if code is still present at
/// evenly spaced blocks up to head; otherwise the age stays unknown, which never counts as
/// established.
async fn first_block_with_code(
    chain: &dyn Chain,
    chain_id: u64,
    address: Address,
    head: u64,
) -> Result<Option<u64>, ChainError> {
    let (mut low, mut high) = (0_u64, head);
    while low < high {
        let middle = low + (high - low) / 2;
        if has_contract_code(chain, chain_id, address, middle).await? {
            high = middle;
        } else {
            low = middle + 1;
        }
    }
    if !has_contract_code(chain, chain_id, address, low).await? {
        return Ok(None);
    }
    let span = head - low;
    for step in 1..=CONFIRM_POINTS {
        let block = low + span * step / (CONFIRM_POINTS + 1);
        if !has_contract_code(chain, chain_id, address, block).await? {
            return Ok(None);
        }
    }
    if !has_contract_code(chain, chain_id, address, head).await? {
        return Ok(None);
    }
    Ok(Some(low))
}

#[cfg(test)]
mod tests {
    use alloy_primitives::Bytes;

    use super::*;
    use crate::chain::{BoxFuture, LogFilter};
    use std::sync::atomic::{AtomicU64, Ordering};

    /// A chain whose code at each block comes from a function, to model redeployments and
    /// delegations that plain "code since block N" fixtures cannot.
    struct CodeAt<F: Fn(u64) -> Bytes + Send + Sync> {
        code: F,
        reads: AtomicU64,
    }

    fn code_at<F: Fn(u64) -> Bytes + Send + Sync>(code: F) -> CodeAt<F> {
        CodeAt {
            code,
            reads: AtomicU64::new(0),
        }
    }

    impl<F: Fn(u64) -> Bytes + Send + Sync> Chain for CodeAt<F> {
        fn head(&self, _: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
            Box::pin(async { Err(ChainError::Rejected) })
        }
        fn logs(
            &self,
            _: u64,
            _: LogFilter,
        ) -> BoxFuture<'_, Result<Vec<crate::chain::ChainLog>, ChainError>> {
            Box::pin(async { Err(ChainError::Rejected) })
        }
        fn call(
            &self,
            _: u64,
            _: Address,
            _: Bytes,
            _: u64,
        ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
            Box::pin(async { Err(ChainError::Rejected) })
        }
        fn code(&self, _: u64, _: Address, block: u64) -> BoxFuture<'_, Result<Bytes, ChainError>> {
            self.reads.fetch_add(1, Ordering::Relaxed);
            let code = (self.code)(block);
            Box::pin(async move { Ok(code) })
        }
        fn storage(
            &self,
            _: u64,
            _: Address,
            _: B256,
            _: u64,
        ) -> BoxFuture<'_, Result<B256, ChainError>> {
            Box::pin(async { Err(ChainError::Rejected) })
        }
        fn block_time(&self, _: u64, _: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
            Box::pin(async { Err(ChainError::Rejected) })
        }
        fn pin(&self, _: u64) -> BoxFuture<'_, Result<crate::chain::PinnedState, ChainError>> {
            Box::pin(async { Err(ChainError::Rejected) })
        }
    }

    fn contract() -> Bytes {
        Bytes::from_static(&[0x60, 0x80])
    }

    const HEAD: u64 = 1_000;

    #[tokio::test]
    async fn finds_the_first_block_of_a_steady_contract() {
        let chain = code_at(|block| {
            if block >= 640 {
                contract()
            } else {
                Bytes::new()
            }
        });
        let found = first_block_with_code(&chain, 1, Address::ZERO, HEAD).await;
        assert_eq!(found, Ok(Some(640)));
    }

    #[tokio::test]
    async fn a_contract_that_was_gone_and_came_back_has_unknown_age() {
        // Code at the probe points of the search, a gap, then a redeployment: bisection alone
        // would land on 100 and report an old contract.
        let chain = code_at(|block| {
            if (100..600).contains(&block) || block >= 900 {
                contract()
            } else {
                Bytes::new()
            }
        });
        let found = first_block_with_code(&chain, 1, Address::ZERO, HEAD).await;
        assert_eq!(found, Ok(None));
    }

    #[tokio::test]
    async fn a_contract_with_no_code_at_head_has_unknown_age() {
        let chain = code_at(|_| Bytes::new());
        let found = first_block_with_code(&chain, 1, Address::ZERO, HEAD).await;
        assert_eq!(found, Ok(None));
    }

    #[test]
    fn delegation_code_is_not_a_contract() {
        let mut delegated = vec![0xef, 0x01, 0x00];
        delegated.extend_from_slice(&[0x11; 20]);
        assert!(is_delegation(&delegated));
        assert!(!is_delegation(&[0x60, 0x80]));
        assert!(!is_delegation(&[0xef, 0x01]));
        assert!(!is_delegation(&[]));
    }

    #[tokio::test]
    async fn delegated_code_does_not_count_as_code_in_the_search() {
        let mut delegated = vec![0xef, 0x01, 0x00];
        delegated.extend_from_slice(&[0x11; 20]);
        let delegated = Bytes::from(delegated);
        let chain = code_at(move |block| {
            if block >= 500 {
                delegated.clone()
            } else {
                Bytes::new()
            }
        });
        let found = first_block_with_code(&chain, 1, Address::ZERO, HEAD).await;
        assert_eq!(found, Ok(None));
    }
}
