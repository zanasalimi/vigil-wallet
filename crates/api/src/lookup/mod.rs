//! What the server can read about one address: its code, its age, whether its source is
//! verified, whether it is a proxy, and what the shared lists say about it.
//!
//! Chain reads that fail make the whole lookup fail, because nothing useful can be said. A
//! failed age or source read leaves that fact unknown, which the risk rules report as an
//! incomplete check and never as safe.

mod sourcify;

use std::future::{Future, poll_fn};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::task::Poll;
use std::time::Duration;

use alloy_primitives::{Address, B256, b256};
use tokio::sync::Semaphore;
use tokio::task::JoinHandle;
use tokio::time::Instant;
use vigil_risk::facts::{AccountKind, HackFlag, HackFlagKind, Observed, Verification};
use vigil_risk::tokens::TokenLists;

pub use sourcify::{FixtureSourcify, HttpSourcify, Sourcify, SourcifyError};

use crate::chain::{BoxFuture, Chain, ChainError};
use crate::store::{SourceMatch, Store};

/// `bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1)`.
const EIP1967_IMPLEMENTATION_SLOT: B256 =
    b256!("360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc");
/// A found source stays good this long; contracts rarely lose it.
const VERIFIED_TTL_SECS: u64 = 24 * 60 * 60;
/// An unverified contract may be verified at any time, so that answer expires sooner.
const UNVERIFIED_TTL_SECS: u64 = 60 * 60;
/// Everything one lookup waits for after it has started. The app gives a risk check four
/// seconds in all, and the head read before the lookup and the signing after it come out of
/// that.
const READ_BUDGET: Duration = Duration::from_millis(2_400);
/// The share of the budget the age search may use; the rest is for reading the timestamp of
/// the block it found.
const SEARCH_BUDGET: Duration = Duration::from_millis(1_900);
/// Blocks probed at once in one round of the age search. Each round divides the range by one
/// more than this, so two rounds already place a contract on a 12 s chain within about eight hours.
const SEARCH_FAN_OUT: u64 = 64;
/// Sourcify is slow and sometimes unreachable. After a failure it is not asked again for this
/// long, so a lookup does not wait on a service that is known to be down.
const SOURCE_COOLDOWN_SECS: u64 = 30;
/// Source fetches in flight at once, including those that outlive the request that began them.
const SOURCE_FETCHES: usize = 32;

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
    /// Unix seconds before which Sourcify is not asked, after a failed answer.
    source_down_until: Arc<AtomicU64>,
    source_fetches: Arc<Semaphore>,
}

/// A source answer being fetched, and when it was read.
type SourceFetch = JoinHandle<Option<(SourceMatch, u64)>>;

/// Where the age search stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Window {
    /// The last block known to hold no code.
    low: u64,
    /// The first block known to hold code.
    high: u64,
    /// Code was seen to disappear after it appeared, so no block can stand for the age.
    gap: bool,
}

/// What the age search made of the history.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Found {
    /// The first block with code.
    Exact(u64),
    /// The search ran out of time: code was there by this block, and may have been for longer.
    /// The age taken from it can only be too young, never too old.
    Latest(u64),
    Unknown,
}

impl Window {
    fn found(self, head: u64) -> Found {
        if self.gap {
            Found::Unknown
        } else if self.high - self.low <= 1 {
            Found::Exact(self.high)
        } else if self.high == head {
            // Code was only seen at head, which would call every contract brand new.
            Found::Unknown
        } else {
            Found::Latest(self.high)
        }
    }
}

impl Lookup {
    #[must_use]
    pub fn new(sourcify: Arc<dyn Sourcify>, tokens: TokenLists) -> Self {
        Self {
            sourcify,
            tokens: Arc::new(tokens),
            source_down_until: Arc::new(AtomicU64::new(0)),
            source_fetches: Arc::new(Semaphore::new(SOURCE_FETCHES)),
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
    /// The slow reads run side by side. A source answer that is not in before the budget ends
    /// keeps being fetched and is stored for the next lookup, which then has it at once.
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
        let started = Instant::now();
        let cached = store.contract_risk(chain_id, address).await.ok().flatten();
        let fresh_source = cached.and_then(|row| {
            let ttl = match row.source {
                Some(SourceMatch::None) => UNVERIFIED_TTL_SECS,
                Some(_) => VERIFIED_TTL_SECS,
                None => return None,
            };
            (now.saturating_sub(row.source_checked_at) < ttl)
                .then_some((row.source?, row.source_checked_at))
        });
        // Started before the code is read: on a slow network the source answer is the longest
        // wait, and a wallet address that turns out to hold no code just drops it.
        let mut fetch = match fresh_source {
            Some(_) => None,
            None => self.fetch_source(store, chain_id, address, now),
        };
        let cached_block = cached.and_then(|row| row.first_seen_block);

        // The implementation slot is read for a wallet too, which costs one read and saves a
        // round for every contract.
        let (code, flags, implementation) = tokio::join!(
            chain.code(chain_id, address, head),
            store.flags_for(chain_id, address),
            self.implementation(chain, chain_id, address, head),
        );
        let code = code?;
        let mut observed = Observed::nothing();
        observed.token = self.tokens.get(chain_id, address).cloned();
        observed.flags = flags.map_err(|_| LookupError::Unavailable)?;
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
            if let Some(fetch) = fetch.take() {
                fetch.abort();
            }
            observed.kind = AccountKind::Eoa;
            return Ok(Read {
                observed,
                source: None,
                implementation: None,
                checked_at: now,
            });
        }
        observed.kind = AccountKind::Contract;
        let implementation = implementation?;
        observed.upgradeable = implementation.is_some();

        let (first_seen, new_block) = self
            .first_seen(chain, chain_id, address, head, cached_block, started)
            .await;
        observed.first_seen_at = first_seen;

        let (source, checked_at) = match (fresh_source, fetch) {
            (Some((source, at)), _) => (Some(source), at),
            (None, Some(mut fetch)) => {
                let wait = READ_BUDGET.saturating_sub(started.elapsed());
                match tokio::time::timeout(wait, &mut fetch).await {
                    Ok(Ok(Some((source, at)))) => (Some(source), at),
                    // Still running, it finishes and stores its answer on its own.
                    _ => (None, now),
                }
            }
            (None, None) => (None, now),
        };
        observed.verification = match source {
            Some(SourceMatch::Full | SourceMatch::Partial) => Verification::Verified,
            Some(SourceMatch::None) => Verification::Unverified,
            None => Verification::Unknown,
        };
        // A failed write only costs the next caller the same reads.
        if new_block.is_some() {
            let _ = store
                .save_contract_risk(chain_id, address, new_block, None, now)
                .await;
        }
        Ok(Read {
            observed,
            source,
            implementation,
            checked_at,
        })
    }

    /// Starts the source fetch on its own task, which stores the answer itself so that it
    /// counts even when the request that asked has stopped waiting. `None` when Sourcify is
    /// known to be down or too many fetches are already running.
    fn fetch_source(
        &self,
        store: &Store,
        chain_id: u64,
        address: Address,
        now: u64,
    ) -> Option<SourceFetch> {
        if now < self.source_down_until.load(Ordering::Relaxed) {
            return None;
        }
        let permit = Arc::clone(&self.source_fetches).try_acquire_owned().ok()?;
        let sourcify = Arc::clone(&self.sourcify);
        let down_until = Arc::clone(&self.source_down_until);
        let store = store.clone();
        Some(tokio::spawn(async move {
            let _permit = permit;
            let Ok(source) = sourcify.status(chain_id, address).await else {
                down_until.store(now.saturating_add(SOURCE_COOLDOWN_SECS), Ordering::Relaxed);
                return None;
            };
            // A failed write only costs the next caller the same read.
            let _ = store
                .save_contract_risk(chain_id, address, None, Some(source), now)
                .await;
            Some((source, now))
        }))
    }

    /// The timestamp of the block the contract first held code in, and the block when this
    /// lookup found it and the store does not have it yet.
    async fn first_seen(
        &self,
        chain: &dyn Chain,
        chain_id: u64,
        address: Address,
        head: u64,
        cached_block: Option<u64>,
        started: Instant,
    ) -> (Option<u64>, Option<u64>) {
        let search_until = started + SEARCH_BUDGET;
        let end = started + READ_BUDGET;
        let (found, store_block) = match cached_block {
            Some(block) => (Found::Exact(block), None),
            None => {
                let mut window = Window {
                    low: 0,
                    high: head,
                    gap: false,
                };
                // Out of time leaves the window where the last finished round put it.
                let _ = tokio::time::timeout_at(
                    search_until,
                    narrow(chain, chain_id, address, &mut window),
                )
                .await;
                let found = window.found(head);
                // A bound is not the answer, so only an exact block is kept.
                (found, matches!(found, Found::Exact(_)).then_some(found))
            }
        };
        let (Found::Exact(block) | Found::Latest(block)) = found else {
            return (None, None);
        };
        let time = tokio::time::timeout_at(end, chain.block_time(chain_id, block))
            .await
            .ok()
            .and_then(Result::ok);
        let new_block = store_block.and(time.map(|_| block));
        (time, new_block)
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

/// Runs the futures side by side and returns their outputs in order.
async fn join_all<T>(mut futures: Vec<(BoxFuture<'_, T>, Option<T>)>) -> Vec<T> {
    poll_fn(|cx| {
        let mut pending = false;
        for (future, output) in &mut futures {
            if output.is_none() {
                match Pin::new(future).poll(cx) {
                    Poll::Ready(value) => *output = Some(value),
                    Poll::Pending => pending = true,
                }
            }
        }
        if pending {
            Poll::Pending
        } else {
            Poll::Ready(())
        }
    })
    .await;
    futures
        .into_iter()
        .filter_map(|(_, output)| output)
        .collect()
}

/// Evenly spaced blocks strictly between `low` and `high`; all of them when there are few.
fn probes(low: u64, high: u64) -> Vec<u64> {
    let gap = high - low - 1;
    if gap <= SEARCH_FAN_OUT {
        return (low + 1..high).collect();
    }
    (1..=SEARCH_FAN_OUT)
        .map(|step| low + (high - low) * step / (SEARCH_FAN_OUT + 1))
        .collect()
}

/// Narrows the window to the first block with code, one round of side-by-side reads at a time.
/// "Has code" is not monotone: a contract that self-destructed and was redeployed, or an
/// account that was delegated, can have code, lose it and have it again, and a search that
/// looked only at the first stretch would make a fresh contract look established. The first
/// round spans the whole history, so a gap anywhere between the block found and head shows as
/// a probe without code after one with code, and leaves the age unknown, which never counts as
/// established.
async fn narrow(
    chain: &dyn Chain,
    chain_id: u64,
    address: Address,
    window: &mut Window,
) -> Result<(), ChainError> {
    while window.high - window.low > 1 {
        let blocks = probes(window.low, window.high);
        let reads = blocks
            .iter()
            .map(|block| {
                let read: BoxFuture<'_, _> =
                    Box::pin(has_contract_code(chain, chain_id, address, *block));
                (read, None)
            })
            .collect();
        let mut seen_code = false;
        let mut next = *window;
        for (block, has_code) in blocks.into_iter().zip(join_all(reads).await) {
            if has_code? {
                if !seen_code {
                    next.high = block;
                }
                seen_code = true;
            } else if seen_code {
                next.gap = true;
            } else {
                next.low = block;
            }
        }
        *window = next;
        if window.gap {
            break;
        }
    }
    Ok(())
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
        /// How long each code read takes, as a slow node would.
        delay: Duration,
    }

    fn code_at<F: Fn(u64) -> Bytes + Send + Sync>(code: F) -> CodeAt<F> {
        CodeAt {
            code,
            reads: AtomicU64::new(0),
            delay: Duration::ZERO,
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
            let delay = self.delay;
            Box::pin(async move {
                tokio::time::sleep(delay).await;
                Ok(code)
            })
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
        fn block_time(&self, _: u64, block: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
            Box::pin(async move { Ok(block * 12) })
        }
        fn pin(&self, _: u64) -> BoxFuture<'_, Result<crate::chain::PinnedState, ChainError>> {
            Box::pin(async { Err(ChainError::Rejected) })
        }
    }

    fn contract() -> Bytes {
        Bytes::from_static(&[0x60, 0x80])
    }

    const HEAD: u64 = 1_000;

    async fn search(chain: &dyn Chain, head: u64) -> Found {
        let mut window = Window {
            low: 0,
            high: head,
            gap: false,
        };
        assert_eq!(narrow(chain, 1, Address::ZERO, &mut window).await, Ok(()));
        window.found(head)
    }

    #[tokio::test]
    async fn finds_the_first_block_of_a_steady_contract() {
        let chain = code_at(|block| {
            if block >= 640 {
                contract()
            } else {
                Bytes::new()
            }
        });
        assert_eq!(search(&chain, HEAD).await, Found::Exact(640));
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
        assert_eq!(search(&chain, HEAD).await, Found::Unknown);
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
    async fn a_search_over_millions_of_blocks_takes_a_few_rounds_not_dozens() {
        let head = 9_600_000;
        let chain = code_at(|block| {
            if block >= 4_848_135 {
                contract()
            } else {
                Bytes::new()
            }
        });
        assert_eq!(search(&chain, head).await, Found::Exact(4_848_135));
        // Four rounds at most, each of at most SEARCH_FAN_OUT reads; a bisection took 23 in
        // a row.
        assert!(chain.reads.load(Ordering::Relaxed) <= 4 * SEARCH_FAN_OUT);
    }

    #[test]
    fn a_window_that_never_left_the_head_says_nothing_about_age() {
        let window = Window {
            low: 0,
            high: HEAD,
            gap: false,
        };
        assert_eq!(window.found(HEAD), Found::Unknown);
        let low_only = Window { low: 500, ..window };
        assert_eq!(low_only.found(HEAD), Found::Unknown);
    }

    fn lookup() -> Lookup {
        Lookup::new(
            Arc::new(FixtureSourcify::new()),
            TokenLists::embedded().unwrap(),
        )
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_node_cuts_the_search_short_and_the_age_is_a_lower_bound() {
        let head = 9_600_000;
        let mut chain = code_at(|block| {
            if block >= 4_848_135 {
                contract()
            } else {
                Bytes::new()
            }
        });
        // Each round takes 1.2 s: one finishes inside the search budget, the second does not.
        chain.delay = Duration::from_millis(1_200);
        let started = Instant::now();
        let (time, stored) = lookup()
            .first_seen(&chain, 1, Address::ZERO, head, None, started)
            .await;
        let seen = time.unwrap() / 12;
        // Code was there by `seen`, and the contract may be older, never younger.
        assert!(seen >= 4_848_135, "{seen}");
        assert!(seen < head);
        assert_eq!(stored, None, "a bound is not stored as the first block");
    }

    #[tokio::test(start_paused = true)]
    async fn a_node_too_slow_for_one_round_leaves_the_age_unknown() {
        let mut chain = code_at(|_| contract());
        chain.delay = Duration::from_secs(5);
        let started = Instant::now();
        let first = lookup()
            .first_seen(&chain, 1, Address::ZERO, 9_600_000, None, started)
            .await;
        assert_eq!(first, (None, None));
    }

    #[tokio::test(start_paused = true)]
    async fn a_stored_first_block_needs_no_search() {
        let chain = code_at(|_| contract());
        let started = Instant::now();
        let first = lookup()
            .first_seen(&chain, 1, Address::ZERO, 1_000, Some(640), started)
            .await;
        assert_eq!(first, (Some(640 * 12), None));
        assert_eq!(chain.reads.load(Ordering::Relaxed), 0);
    }
}
