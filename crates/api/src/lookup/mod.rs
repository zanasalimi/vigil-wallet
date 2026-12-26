//! What the server can read about one address: its code, its age, whether its source is
//! verified, whether it is a proxy, and what the shared lists say about it.
//!
//! Chain reads that fail make the whole lookup fail, because nothing useful can be said. A
//! failed age or source read leaves that fact unknown, which the risk rules report as an
//! incomplete check and never as safe.

mod sourcify;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use alloy_primitives::{Address, B256, b256};
use tokio::sync::Semaphore;
use tokio::task::JoinHandle;
use tokio::time::Instant;
use vigil_risk::facts::{AccountKind, HackFlag, HackFlagKind, Observed, Verification};
use vigil_risk::tokens::TokenLists;

pub use sourcify::{FixtureSourcify, HttpSourcify, Sourcify, SourcifyError};

use crate::chain::{BoxFuture, Chain, ChainError};
use crate::concurrent::join_all;
use crate::store::{SourceMatch, Store};

/// `bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1)`.
const EIP1967_IMPLEMENTATION_SLOT: B256 =
    b256!("360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc");
/// A found source stays good this long; contracts rarely lose it.
const VERIFIED_TTL_SECS: u64 = 24 * 60 * 60;
/// An unverified contract may be verified at any time, so that answer expires sooner.
const UNVERIFIED_TTL_SECS: u64 = 60 * 60;
/// Everything one lookup waits for after it has started, for a risk check. The app gives that
/// four seconds in all, and the head read before the lookup and the signing after it come out
/// of that.
pub const READ_BUDGET: Duration = Duration::from_millis(2_100);
/// What the age search leaves of a budget for reading the timestamp of the block it found.
const TIMESTAMP_RESERVE: Duration = Duration::from_millis(500);
/// Age searches kept between lookups, so that one cut short is finished by the next.
const KEPT_WINDOWS: usize = 4_096;
/// Blocks probed at once in a round of the age search after the first. Each round divides the
/// range by one more than this.
const SEARCH_FAN_OUT: u64 = 16;
/// Cap on the first round, whose reads reach back to the start of the chain.
const MAX_HISTORY_PROBES: usize = 24;
/// Of those, the ones spread evenly over the history.
const EVEN_PROBES: usize = 4;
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
    /// The code an EIP-7702 account delegates to. The facts above are that code's.
    pub delegation: Option<Address>,
    /// Unix seconds of the oldest upstream read behind the facts.
    pub checked_at: u64,
}

impl Read {
    /// The read as it counts for an account that holds an allowance or is paid. A delegated
    /// account is still a key holder that can re-delegate in any block, so whatever its
    /// delegate is, it is a wallet.
    #[must_use]
    pub fn as_holder(&self) -> Self {
        let mut held = self.clone();
        if held.delegation.is_some() {
            held.observed.kind = AccountKind::Eoa;
            held.observed.upgradeable = false;
            held.observed.first_seen_at = None;
            held.observed.verification = Verification::Unknown;
        }
        held
    }
}

#[derive(Clone)]
pub struct Lookup {
    sourcify: Arc<dyn Sourcify>,
    tokens: Arc<TokenLists>,
    /// Chains whose Sourcify answers failed lately, until when it is not asked.
    source_down_until: Cooldown,
    source_fetches: Arc<Semaphore>,
    /// Where each unfinished age search stopped. What it holds is history, which does not
    /// change: no code before `low`, code at `high`. It is lost on restart, which only costs a
    /// search.
    windows: Arc<Mutex<HashMap<(u64, Address), Window>>>,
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

/// When Sourcify may be asked again, per chain: a rate limit or outage on one chain says
/// nothing about the others.
#[derive(Clone, Default)]
struct Cooldown(Arc<Mutex<HashMap<u64, u64>>>);

impl Cooldown {
    fn is_active(&self, chain_id: u64, now: u64) -> bool {
        self.0
            .lock()
            .ok()
            .and_then(|until| until.get(&chain_id).copied())
            .is_some_and(|until| now < until)
    }

    /// Only a service that did not answer pauses lookups. An answer in an unexpected shape is
    /// about one contract, and a contract someone deployed to provoke it must not be able to
    /// switch verification off for everyone.
    fn record(&self, chain_id: u64, now: u64, error: SourcifyError) {
        if error != SourcifyError::Unavailable {
            return;
        }
        if let Ok(mut until) = self.0.lock() {
            until.insert(chain_id, now.saturating_add(SOURCE_COOLDOWN_SECS));
        }
    }
}

/// What a search that finished should leave behind when another search of the same contract
/// kept its own result meanwhile. A gap seen by either is a gap, and only a narrower window
/// that lies inside the kept one replaces it: a result that contradicts the kept one is not
/// trusted over it.
fn merge_window(kept: Option<Window>, found: Window) -> Window {
    let Some(kept) = kept else {
        return found;
    };
    let gap = kept.gap || found.gap;
    let inside = found.low >= kept.low && found.high <= kept.high;
    if inside {
        Window { gap, ..found }
    } else {
        Window { gap, ..kept }
    }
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
            source_down_until: Cooldown::default(),
            source_fetches: Arc::new(Semaphore::new(SOURCE_FETCHES)),
            windows: Arc::default(),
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
    /// The slow reads run side by side and give up when `budget` is spent, leaving that fact
    /// unknown. A source answer that is not in by then keeps being fetched and is stored for
    /// the next lookup, which then has it at once.
    ///
    /// # Errors
    ///
    /// `Unavailable` when the code, the implementation slot or the flags cannot be read.
    #[allow(
        clippy::too_many_arguments,
        reason = "each is a distinct input of one read"
    )]
    pub async fn read(
        &self,
        chain: &dyn Chain,
        store: &Store,
        chain_id: u64,
        address: Address,
        head: u64,
        now: u64,
        budget: Duration,
    ) -> Result<Read, LookupError> {
        self.read_account(chain, store, chain_id, address, head, now, budget, true)
            .await
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "each is a distinct input of one read"
    )]
    async fn read_account(
        &self,
        chain: &dyn Chain,
        store: &Store,
        chain_id: u64,
        address: Address,
        head: u64,
        now: u64,
        budget: Duration,
        follow_delegation: bool,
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
        let (code, flags, implementation, stored_time) = tokio::join!(
            chain.code(chain_id, address, head),
            store.flags_for(chain_id, address),
            self.implementation(chain, chain_id, address, head),
            async {
                match cached_block {
                    Some(block) => tokio::time::timeout(budget, chain.block_time(chain_id, block))
                        .await
                        .ok()
                        .and_then(Result::ok),
                    None => None,
                }
            },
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
        if code.is_empty() {
            if let Some(fetch) = fetch.take() {
                fetch.abort();
            }
            observed.kind = AccountKind::Eoa;
            return Ok(Read {
                observed,
                source: None,
                implementation: None,
                delegation: None,
                checked_at: now,
            });
        }
        // An EIP-7702 account runs its delegate's code for whoever calls it, so it is judged
        // as that code: its verification, age and upgradeability. A delegate that is itself a
        // delegation is not followed, because the chain does not follow it either.
        if follow_delegation && let Some(delegate) = delegate_of(&code) {
            if let Some(fetch) = fetch.take() {
                fetch.abort();
            }
            let followed = Box::pin(
                self.read_account(chain, store, chain_id, delegate, head, now, budget, false),
            )
            .await?;
            let mut judged = followed.observed;
            judged.token = observed.token;
            judged.flags = observed.flags;
            judged.phishing_listed = observed.phishing_listed;
            // The account can point at other code in any block, so whatever it runs today it
            // is judged as upgradeable.
            if judged.kind == AccountKind::Contract {
                judged.upgradeable = true;
            }
            // Delegating to an account without code leaves a plain wallet.
            return Ok(Read {
                observed: judged,
                source: followed.source,
                implementation: followed.implementation,
                delegation: Some(delegate),
                checked_at: followed.checked_at,
            });
        }
        observed.kind = AccountKind::Contract;
        let implementation = implementation?;
        observed.upgradeable = implementation.is_some();

        let (first_seen, new_block) = match cached_block {
            Some(_) => (stored_time, None),
            None => {
                self.search_first_seen(chain, chain_id, address, head, started, budget)
                    .await
            }
        };
        observed.first_seen_at = first_seen;

        let (source, checked_at) = match (fresh_source, fetch) {
            (Some((source, at)), _) => (Some(source), at),
            (None, Some(mut fetch)) => {
                let wait = budget.saturating_sub(started.elapsed());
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
            delegation: None,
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
        if self.source_down_until.is_active(chain_id, now) {
            return None;
        }
        let permit = Arc::clone(&self.source_fetches).try_acquire_owned().ok()?;
        let sourcify = Arc::clone(&self.sourcify);
        let down_until = self.source_down_until.clone();
        let store = store.clone();
        Some(tokio::spawn(async move {
            let _permit = permit;
            let source = match sourcify.status(chain_id, address).await {
                Ok(source) => source,
                Err(error) => {
                    down_until.record(chain_id, now, error);
                    return None;
                }
            };
            // A failed write only costs the next caller the same read.
            let _ = store
                .save_contract_risk(chain_id, address, None, Some(source), now)
                .await;
            Some((source, now))
        }))
    }

    /// The timestamp of the block the contract first held code in, and that block when it is
    /// exact and so worth storing. A search that ran out of time gives the timestamp of the
    /// latest block it saw code in, which understates the age.
    async fn search_first_seen(
        &self,
        chain: &dyn Chain,
        chain_id: u64,
        address: Address,
        head: u64,
        started: Instant,
        budget: Duration,
    ) -> (Option<u64>, Option<u64>) {
        let key = (chain_id, address);
        let mut window = self
            .windows
            .lock()
            .ok()
            .and_then(|kept| kept.get(&key).copied())
            .filter(|kept| kept.high <= head)
            .unwrap_or(Window {
                low: 0,
                high: head,
                gap: false,
            });
        // Out of time leaves the window where the last finished round put it.
        let _ = tokio::time::timeout_at(
            started + budget.saturating_sub(TIMESTAMP_RESERVE),
            narrow(chain, chain_id, address, head, &mut window),
        )
        .await;
        if let Ok(mut kept) = self.windows.lock() {
            // Another search of this contract may have stored its result while this one ran.
            window = merge_window(kept.get(&key).copied(), window);
            if kept.len() >= KEPT_WINDOWS {
                kept.clear();
            }
            kept.insert(key, window);
        }
        let (Found::Exact(block) | Found::Latest(block)) = window.found(head) else {
            return (None, None);
        };
        let time =
            tokio::time::timeout_at(started + READ_BUDGET, chain.block_time(chain_id, block))
                .await
                .ok()
                .and_then(Result::ok);
        let exact = matches!(window.found(head), Found::Exact(_));
        (time, time.and(exact.then_some(block)))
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
    delegate_of(code).is_some()
}

fn delegate_of(code: &[u8]) -> Option<Address> {
    let target = code.strip_prefix(&DELEGATION_PREFIX)?;
    (target.len() == 20).then(|| Address::from_slice(target))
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

/// The first round looks at the whole history, closer together near head: a contract a user
/// is about to deal with is usually weeks old, not years, and a reading that is cut short
/// there is then off by half at most. Distances from head double each time.
fn history_probes(head: u64) -> Vec<u64> {
    let near = (8..56_u32)
        .map(|shift| 1_u64 << shift)
        .take_while(|distance| *distance < head)
        .take(MAX_HISTORY_PROBES - EVEN_PROBES)
        .map(|distance| head - distance);
    // Evenly spaced as well, so that code which came and went anywhere in the history shows.
    let parts = EVEN_PROBES as u64 + 1;
    let even = (1..parts).map(|step| share(head, step, parts));
    let mut blocks: Vec<u64> = near.chain(even).filter(|block| *block > 0).collect();
    blocks.sort_unstable();
    blocks.dedup();
    blocks
}

/// `step` parts of `span` cut into `parts`, for `step` below `parts`. Multiplied in 128 bits,
/// because the block number comes from a node.
fn share(span: u64, step: u64, parts: u64) -> u64 {
    let product = u128::from(span) * u128::from(step) / u128::from(parts);
    u64::try_from(product).unwrap_or(span)
}

/// The blocks one round reads: the history grid for a window that still spans it all, then
/// evenly spaced blocks strictly between `low` and `high`, or every one when there are few.
fn probes(window: &Window, head: u64) -> Vec<u64> {
    let (low, high) = (window.low, window.high);
    if low == 0 && high == head {
        let grid = history_probes(head);
        if !grid.is_empty() {
            return grid;
        }
    }
    if high - low - 1 <= SEARCH_FAN_OUT {
        return (low + 1..high).collect();
    }
    (1..=SEARCH_FAN_OUT)
        .map(|step| low + share(high - low, step, SEARCH_FAN_OUT + 1))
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
    head: u64,
    window: &mut Window,
) -> Result<(), ChainError> {
    while window.high - window.low > 1 {
        let blocks = probes(window, head);
        let reads = blocks
            .iter()
            .map(|block| {
                let read: BoxFuture<'_, _> =
                    Box::pin(has_contract_code(chain, chain_id, address, *block));
                read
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
        fn transaction_sender(
            &self,
            _: u64,
            _: B256,
        ) -> BoxFuture<'_, Result<Option<Address>, ChainError>> {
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

    async fn search(chain: &dyn Chain, head: u64) -> Found {
        let mut window = Window {
            low: 0,
            high: head,
            gap: false,
        };
        assert_eq!(
            narrow(chain, 1, Address::ZERO, head, &mut window).await,
            Ok(())
        );
        window.found(head)
    }

    #[test]
    fn probing_up_to_the_last_block_number_does_not_overflow() {
        for low in [0, 1] {
            let window = Window {
                low,
                high: u64::MAX,
                gap: false,
            };
            let blocks = probes(&window, u64::MAX);
            assert!(!blocks.is_empty());
            assert!(blocks.iter().all(|block| *block > low && *block < u64::MAX));
            assert!(blocks.is_sorted());
        }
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
        // Six rounds side by side; a bisection took 23 reads one after another.
        let reads = usize::try_from(chain.reads.load(Ordering::Relaxed)).unwrap();
        assert!(reads <= MAX_HISTORY_PROBES + 6 * usize::try_from(SEARCH_FAN_OUT).unwrap());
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
            .search_first_seen(&chain, 1, Address::ZERO, head, started, READ_BUDGET)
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
            .search_first_seen(&chain, 1, Address::ZERO, 9_600_000, started, READ_BUDGET)
            .await;
        assert_eq!(first, (None, None));
    }

    #[test]
    fn the_first_round_reaches_back_to_the_start_and_is_closer_together_near_head() {
        let head = 9_600_000;
        let blocks = history_probes(head);
        assert!(blocks.len() <= MAX_HISTORY_PROBES);
        // The nearest probes are about fifty minutes back on a chain with 12 s blocks, and
        // the farthest is near the start.
        assert!(blocks.last().is_some_and(|last| head - last >= 256));
        assert!(blocks.first().is_some_and(|first| *first < 1_500_000));
        // Within the first stretch, each probe is at most twice as far from head as the last.
        let near: Vec<u64> = blocks
            .iter()
            .rev()
            .map(|block| head - block)
            .take_while(|distance| *distance < 1_000_000)
            .collect();
        for pair in near.windows(2) {
            assert!(pair[1] <= pair[0] * 2, "{pair:?}");
        }
    }

    #[tokio::test]
    async fn a_short_chain_is_searched_to_the_exact_block() {
        let chain = code_at(|block| {
            if block >= 30 {
                contract()
            } else {
                Bytes::new()
            }
        });
        assert_eq!(search(&chain, 50).await, Found::Exact(30));
    }

    #[tokio::test(start_paused = true)]
    async fn a_search_cut_short_is_carried_on_by_the_next_lookup() {
        let head = 9_600_000;
        let mut chain = code_at(|block| {
            if block >= 4_848_135 {
                contract()
            } else {
                Bytes::new()
            }
        });
        chain.delay = Duration::from_millis(1_200);
        let lookup = lookup();
        let mut stored = None;
        for _ in 0..8 {
            let started = Instant::now();
            let (_, exact) = lookup
                .search_first_seen(&chain, 1, Address::ZERO, head, started, READ_BUDGET)
                .await;
            if exact.is_some() {
                stored = exact;
                break;
            }
        }
        assert_eq!(stored, Some(4_848_135));
    }

    fn window(low: u64, high: u64, gap: bool) -> Window {
        Window { low, high, gap }
    }

    #[test]
    fn a_narrower_window_that_agrees_replaces_the_kept_one() {
        let kept = window(10, 900, false);
        assert_eq!(
            merge_window(Some(kept), window(400, 500, false)),
            window(400, 500, false)
        );
        assert_eq!(
            merge_window(None, window(400, 500, false)),
            window(400, 500, false)
        );
    }

    #[test]
    fn a_wider_window_never_widens_the_kept_one() {
        let kept = window(400, 500, false);
        assert_eq!(merge_window(Some(kept), window(10, 900, false)), kept);
    }

    #[test]
    fn a_window_that_disagrees_with_the_kept_one_does_not_replace_it() {
        let kept = window(400, 500, false);
        assert_eq!(merge_window(Some(kept), window(600, 700, false)), kept);
    }

    #[test]
    fn a_gap_seen_by_either_search_is_kept() {
        let with_gap = window(400, 500, true);
        assert!(merge_window(Some(window(10, 900, false)), with_gap).gap);
        assert!(merge_window(Some(with_gap), window(450, 460, false)).gap);
    }

    #[test]
    fn an_unavailable_answer_pauses_sourcify_for_that_chain_only() {
        let cooldown = Cooldown::default();
        cooldown.record(1, 100, SourcifyError::Unavailable);
        assert!(cooldown.is_active(1, 100));
        assert!(!cooldown.is_active(10, 100));
        assert!(!cooldown.is_active(1, 100 + SOURCE_COOLDOWN_SECS));
    }

    #[test]
    fn an_unexpected_answer_about_one_contract_pauses_nothing() {
        let cooldown = Cooldown::default();
        cooldown.record(1, 100, SourcifyError::Malformed);
        assert!(!cooldown.is_active(1, 100));
    }
}
