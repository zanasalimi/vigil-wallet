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
        if code.is_empty() {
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
            .and_then(Result::ok),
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

/// The first block at which `address` has code, by bisection. Code is assumed to stay once it
/// appears; a contract that self-destructed and was redeployed reads as the later deployment's
/// first block only if the search lands there, which makes it look younger, never older.
async fn first_block_with_code(
    chain: &dyn Chain,
    chain_id: u64,
    address: Address,
    head: u64,
) -> Result<u64, ChainError> {
    let (mut low, mut high) = (0_u64, head);
    while low < high {
        let middle = low + (high - low) / 2;
        if chain.code(chain_id, address, middle).await?.is_empty() {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    Ok(low)
}
