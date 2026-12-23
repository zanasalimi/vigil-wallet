//! `POST /v1/vaults/queue`: the queued items of one Delay module, read from its logs and state
//! at one block and forgotten.
//!
//! The answer is an accelerator. The app compares it with the chain before it shows a row and
//! has a path that uses RPC alone, so a short or wrong answer costs time, never funds. For that
//! reason the server never reports an item as executed or cancelled: it states the Delay's
//! counters at one block and the items, and leaves the arithmetic to the app.

use std::collections::{BTreeMap, BTreeSet};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use alloy_primitives::{Address, B256, U256};
use alloy_sol_types::{SolCall, SolEvent, sol};
use axum::Extension;
use axum::body::Bytes;
use axum::extract::{ConnectInfo, State};
use axum::http::HeaderMap;
use axum::response::Response;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use tokio::task::JoinSet;

use crate::chain::{Chain, ChainError, ChainLog, LogFilter};
use crate::error::{ApiError, Reason};
use crate::rate_limit::{Limit, RouteLimiter, charge};
use crate::request::{address, decimal_u64, invalid, json_body, required};
use crate::respond::{self, Binding};
use crate::time::rfc3339;
use crate::vaults::{vault_chain, verify_vault};
use crate::{AppState, RequestHash, ScanSettings};

sol! {
    function queueNonce() external view returns (uint256);
    function txNonce() external view returns (uint256);
    function txCooldown() external view returns (uint256);
    function txExpiration() external view returns (uint256);
    function txCreatedAt(uint256 nonce) external view returns (uint256);
    event TransactionAdded(
        uint256 indexed queueNonce,
        bytes32 indexed txHash,
        address to,
        uint256 value,
        bytes data,
        uint8 operation
    );
}

const LIFETIME_SECS: u64 = 60;
/// Items in one answer, which the contract promises.
const MAX_ITEMS: usize = 200;
/// The largest answer, which the contract promises.
const MAX_RESPONSE_BYTES: usize = 256 * 1024;
/// Call data longer than this is left out; the app reads that log itself.
const MAX_DATA_BYTES: usize = 4 * 1024;
/// Requests one answer may make for logs, counting every split of an over-large range. A
/// vault's queue is a few items, so a long scan means a Delay that is lying about its nonces.
const MAX_LOG_REQUESTS: u32 = 16;
/// The route's own allowance of upstream calls, charged for the calls a scan makes. Kept apart from
/// simulation so a burst of queue reads cannot use up the provider quota simulations need. A
/// full answer of 200 items costs about 450 calls, so one address can ask for a few of them a
/// minute.
pub(crate) const LOG_BUDGET: Limit = Limit {
    per_ip: 640,
    global: 3_000,
    window: Duration::from_secs(60),
};

/// Charged for every scan the route makes.
#[derive(Clone)]
pub(crate) struct LogBudget(pub(crate) RouteLimiter);
/// Block times and sender lookups together, after the scan; the request has ten seconds.
const AUX_BUDGET: Duration = Duration::from_secs(3);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    chain_id: Option<String>,
    safe: Option<String>,
    delay_module: Option<String>,
    from_nonce: Option<String>,
}

#[derive(Serialize)]
struct Body {
    queue_nonce: String,
    tx_nonce: String,
    cooldown: String,
    expiration: String,
    items: Vec<ItemJson>,
    to_nonce: String,
    has_more: bool,
}

#[derive(Serialize)]
struct ItemJson {
    nonce: String,
    /// The Delay's stored hash for the nonce, lowercase hex.
    tx_hash: String,
    to: String,
    value: String,
    /// Base64url of the call data; `null` when it is over 4 KiB.
    data: Option<String>,
    operation: u8,
    queued_at: String,
    block_number: String,
    /// Sender of the queueing transaction; `null` when it could not be read in time.
    tx_from: Option<String>,
}

pub(crate) async fn queue(
    State(state): State<AppState>,
    Extension(request): Extension<RequestHash>,
    Extension(budget): Extension<LogBudget>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    let parsed: Request = json_body(&headers, &body)?;
    let chain_id = vault_chain(required(parsed.chain_id.as_deref(), "chain_id")?)?;
    let safe = address(required(parsed.safe.as_deref(), "safe")?, "safe")?;
    let module = address(
        required(parsed.delay_module.as_deref(), "delay_module")?,
        "delay_module",
    )?;
    let from_nonce = U256::from(decimal_u64(
        required(parsed.from_nonce.as_deref(), "from_nonce")?,
        "from_nonce",
    )?);

    let chain = state.services.chain.as_ref();
    let head = chain.head(chain_id).await.map_err(unavailable)?;
    // Anything but a real vault's Delay is refused before it costs a log scan; otherwise a fake
    // Delay could name any queue nonce and have the server read its logs for it.
    verify_vault(chain, chain_id, safe, module, head).await?;
    let counters = read_counters(chain, chain_id, module, head).await?;

    let mut items = Vec::new();
    let mut to_nonce = counters.queue_nonce.max(from_nonce);
    let mut has_more = false;
    if from_nonce < counters.queue_nonce {
        // The bisection reads one block time per halving of the chain's history, and the first
        // read of the queue is one more call.
        let bisection = u64::from(u64::BITS - head.leading_zeros()) + 1;
        charge(
            &budget.0,
            peer.ip(),
            u64::from(MAX_LOG_REQUESTS) + bisection + 1,
        )
        .await?;
        let found = find_items(
            chain,
            chain_id,
            module,
            from_nonce,
            counters.queue_nonce,
            head,
            &state.services.scan,
        )
        .await?;
        // One time per distinct block and one sender per distinct transaction, each a call of
        // its own, are only known now.
        let lookups: usize = found
            .logs
            .iter()
            .map(|(_, log)| log.block_number)
            .collect::<BTreeSet<_>>()
            .len()
            + found
                .logs
                .iter()
                .map(|(_, log)| log.tx_hash)
                .collect::<BTreeSet<_>>()
                .len();
        charge(
            &budget.0,
            peer.ip(),
            u64::try_from(lookups).unwrap_or(u64::MAX),
        )
        .await?;
        let page = describe(&state, chain_id, found.logs).await?;
        has_more = found.more || !found.complete || page.cut;
        items = page.items;
        if has_more {
            // Resume after the last item that is in this answer. With none, the scan made no
            // progress, and a client told to ask again from the same place would loop.
            let last = items
                .last()
                .and_then(|item| item.nonce.parse::<U256>().ok())
                .ok_or(ApiError::Unavailable)?;
            to_nonce = last + U256::from(1);
        } else {
            to_nonce = counters.queue_nonce;
        }
    }

    let body = Body {
        queue_nonce: counters.queue_nonce.to_string(),
        tx_nonce: counters.tx_nonce.to_string(),
        cooldown: counters.cooldown.to_string(),
        expiration: counters.expiration.to_string(),
        items,
        to_nonce: to_nonce.to_string(),
        has_more,
    };
    respond::signed(
        &state,
        request,
        Binding {
            chain_id,
            block_number: head,
            lifetime_secs: LIFETIME_SECS,
        },
        &body,
    )
}

fn unavailable(error: ChainError) -> ApiError {
    // The answer to the app is a bare 503, so the cause is kept here for the operator.
    tracing::warn!(event = "vault_queue_chain_error", %error, "vault queue read failed");
    ApiError::Unavailable
}

struct Counters {
    queue_nonce: U256,
    tx_nonce: U256,
    cooldown: U256,
    expiration: U256,
}

/// The Delay's four counters at `head`. A module that does not answer one is not a Delay.
async fn read_counters(
    chain: &dyn Chain,
    chain_id: u64,
    module: Address,
    head: u64,
) -> Result<Counters, ApiError> {
    let read = |data: Vec<u8>| async move {
        match chain.call(chain_id, module, data.into(), head).await {
            Ok(word) => Ok(U256::try_from_be_slice(&word).filter(|_| word.len() == 32)),
            Err(ChainError::Rejected | ChainError::Malformed) => Ok(None),
            Err(other) => Err(unavailable(other)),
        }
    };
    let (queue_nonce, tx_nonce, cooldown, expiration) = tokio::try_join!(
        read(queueNonceCall {}.abi_encode()),
        read(txNonceCall {}.abi_encode()),
        read(txCooldownCall {}.abi_encode()),
        read(txExpirationCall {}.abi_encode()),
    )?;
    match (queue_nonce, tx_nonce, cooldown, expiration) {
        (Some(queue_nonce), Some(tx_nonce), Some(cooldown), Some(expiration)) => Ok(Counters {
            queue_nonce,
            tx_nonce,
            cooldown,
            expiration,
        }),
        _ => Err(invalid("delay_module", Reason::InvalidValue)),
    }
}

struct Found {
    /// Queued-item logs of nonces from `from_nonce` on, oldest first, one per nonce.
    logs: Vec<(U256, ChainLog)>,
    /// The scan reached the head.
    complete: bool,
    /// More items were found than one answer holds.
    more: bool,
}

/// Reads the module's `TransactionAdded` logs from the block that queued `from_nonce`.
async fn find_items(
    chain: &dyn Chain,
    chain_id: u64,
    module: Address,
    from_nonce: U256,
    queue_nonce: U256,
    head: u64,
    settings: &ScanSettings,
) -> Result<Found, ApiError> {
    let created = read_created_at(chain, chain_id, module, from_nonce, head).await?;
    let start = first_block_at_or_after(chain, chain_id, created, head).await?;

    let deadline = tokio::time::Instant::now() + settings.budget;
    let mut logs: BTreeMap<U256, ChainLog> = BTreeMap::new();
    let mut span = settings.chunk_blocks.max(1);
    let mut next = start;
    let mut requests = 0;
    let mut first = true;
    let mut complete = true;
    while next <= head {
        if tokio::time::Instant::now() >= deadline || requests >= MAX_LOG_REQUESTS {
            complete = false;
            break;
        }
        let to_block = head.min(next.saturating_add(span - 1));
        requests += 1;
        match chain
            .logs(
                chain_id,
                LogFilter {
                    from_block: next,
                    to_block,
                    addresses: vec![module],
                    topic0: vec![TransactionAdded::SIGNATURE_HASH],
                    topic1: None,
                },
            )
            .await
        {
            Ok(chunk) => {
                for log in chunk {
                    // The first topic after the signature is the queue nonce.
                    let Some(nonce) = log.topics.get(1).map(|t| U256::from_be_bytes(t.0)) else {
                        continue;
                    };
                    if nonce >= from_nonce && nonce < queue_nonce {
                        logs.entry(nonce).or_insert(log);
                    }
                }
                next = to_block.saturating_add(1);
                first = false;
            }
            Err(ChainError::RangeTooLarge) if span > 1 => span = (span / 2).max(1),
            Err(error) if first => return Err(unavailable(error)),
            Err(_) => {
                complete = false;
                break;
            }
        }
        if logs.len() > MAX_ITEMS {
            break;
        }
        // Every nonce asked for is queued at or after the start, so once all are found the
        // blocks up to the head hold nothing more, and reading them would only spend the budget.
        if U256::from(logs.len()) >= queue_nonce.saturating_sub(from_nonce) {
            next = head.saturating_add(1);
            break;
        }
    }
    let more = logs.len() > MAX_ITEMS;
    Ok(Found {
        logs: logs.into_iter().take(MAX_ITEMS).collect(),
        complete: complete && next > head,
        more,
    })
}

async fn read_created_at(
    chain: &dyn Chain,
    chain_id: u64,
    module: Address,
    nonce: U256,
    head: u64,
) -> Result<u64, ApiError> {
    let data = txCreatedAtCall { nonce }.abi_encode();
    let word = chain
        .call(chain_id, module, data.into(), head)
        .await
        .map_err(unavailable)?;
    U256::try_from_be_slice(&word)
        .filter(|_| word.len() == 32)
        .and_then(|time| u64::try_from(time).ok())
        .filter(|time| *time != 0)
        .ok_or(ApiError::Unavailable)
}

/// The first block whose time is at or after `time`, one block earlier to be safe. Block times
/// never decrease, so a binary search finds it, inside the window [`bracket`] gives. Blocks the
/// node no longer keeps count as earlier than any time.
async fn first_block_at_or_after(
    chain: &dyn Chain,
    chain_id: u64,
    time: u64,
    head: u64,
) -> Result<u64, ApiError> {
    let (mut low, mut high) = bracket(chain, chain_id, time, head).await?;
    while low < high {
        let middle = low + (high - low) / 2;
        let stamp = match chain.block_time(chain_id, middle).await {
            Ok(stamp) => stamp,
            // A node that pruned its early history refuses those blocks. Their logs cannot be
            // read either, so the search goes on above them.
            Err(ChainError::Rejected) => {
                low = middle + 1;
                continue;
            }
            Err(error) => return Err(unavailable(error)),
        };
        if stamp < time {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    Ok(low.saturating_sub(1))
}

/// Blocks behind the head whose times give the chain's pace.
const PACE_SAMPLE: u64 = 1_000;

/// A window that holds the block of `time`. Halving all of a tall chain's history takes more
/// reads in a row than a request has time for, so the pace of the blocks behind the head places
/// `time` first, and the window around that guess widens until it is known to hold the answer.
/// An uneven pace only costs more reads; the whole history is the last resort.
async fn bracket(
    chain: &dyn Chain,
    chain_id: u64,
    time: u64,
    head: u64,
) -> Result<(u64, u64), ApiError> {
    if head <= PACE_SAMPLE {
        return Ok((0, head));
    }
    let (head_time, sample_time) = tokio::join!(
        chain.block_time(chain_id, head),
        chain.block_time(chain_id, head - PACE_SAMPLE)
    );
    let head_time = head_time.map_err(unavailable)?;
    let Ok(sample_time) = sample_time else {
        return Ok((0, head));
    };
    if time > head_time {
        return Ok((head, head));
    }
    let span = head_time.saturating_sub(sample_time);
    if span == 0 {
        return Ok((0, head));
    }
    let gap = (head_time - time).saturating_mul(PACE_SAMPLE) / span;
    let estimate = head.saturating_sub(gap);
    let mut width = (gap / 1_024).max(8);
    loop {
        let low = estimate.saturating_sub(width);
        let high = estimate.saturating_add(width).min(head);
        if low == 0 && high == head {
            return Ok((0, head));
        }
        let (low_time, high_time) = tokio::join!(
            chain.block_time(chain_id, low),
            chain.block_time(chain_id, high)
        );
        let below = low == 0
            || match low_time {
                Ok(stamp) => stamp < time,
                Err(ChainError::Rejected) => true,
                Err(error) => return Err(unavailable(error)),
            };
        let above = high == head || high_time.map_err(unavailable)? >= time;
        if below && above {
            return Ok((low, high));
        }
        width = width.saturating_mul(4);
    }
}

struct Page {
    items: Vec<ItemJson>,
    /// Items were left out to keep the answer within its size.
    cut: bool,
}

/// Turns logs into items, adding the time and sender of each queueing transaction. A time the
/// chain does not give in time fails the answer: an item without one would be shown wrong.
async fn describe(
    state: &AppState,
    chain_id: u64,
    logs: Vec<(U256, ChainLog)>,
) -> Result<Page, ApiError> {
    let blocks: BTreeSet<u64> = logs.iter().map(|(_, log)| log.block_number).collect();
    let hashes: BTreeSet<B256> = logs.iter().map(|(_, log)| log.tx_hash).collect();
    let mut times = JoinSet::new();
    for block in blocks {
        let chain = Arc::clone(&state.services.chain);
        times.spawn(async move { (block, chain.block_time(chain_id, block).await) });
    }
    let mut senders = JoinSet::new();
    for hash in hashes {
        let chain = Arc::clone(&state.services.chain);
        senders.spawn(async move { (hash, chain.transaction_sender(chain_id, hash).await) });
    }

    let mut block_times = BTreeMap::new();
    let mut tx_senders = BTreeMap::new();
    let read = tokio::time::timeout(AUX_BUDGET, async {
        while let Some(done) = times.join_next().await {
            if let Ok((block, Ok(time))) = done {
                block_times.insert(block, time);
            }
        }
        while let Some(done) = senders.join_next().await {
            if let Ok((hash, Ok(Some(sender)))) = done {
                tx_senders.insert(hash, sender);
            }
        }
    })
    .await;
    // A sender that did not arrive in time is `null`; a missing time is not recoverable.
    let _ = read;

    let mut items = Vec::new();
    let mut size = 0;
    let mut cut = false;
    for (nonce, log) in logs {
        let Some(event) =
            TransactionAdded::decode_raw_log(log.topics.iter().copied(), &log.data).ok()
        else {
            continue;
        };
        let Some(queued_at) = block_times.get(&log.block_number) else {
            return Err(ApiError::Unavailable);
        };
        let item = ItemJson {
            nonce: nonce.to_string(),
            tx_hash: alloy_primitives::hex::encode(event.txHash),
            to: event.to.to_checksum(None),
            value: event.value.to_string(),
            data: (event.data.len() <= MAX_DATA_BYTES).then(|| URL_SAFE_NO_PAD.encode(&event.data)),
            operation: event.operation,
            queued_at: rfc3339(*queued_at),
            block_number: log.block_number.to_string(),
            tx_from: tx_senders
                .get(&log.tx_hash)
                .map(|sender| sender.to_checksum(None)),
        };
        size += serde_json::to_vec(&item)
            .map_err(|_| ApiError::Internal)?
            .len();
        if size > MAX_RESPONSE_BYTES - 1024 {
            cut = true;
            break;
        }
        items.push(item);
    }
    Ok(Page { items, cut })
}

#[cfg(test)]
mod tests {
    use alloy_primitives::{Bytes, address};
    use alloy_sol_types::SolValue;

    use super::*;
    use crate::chain::FixtureChain;

    const MODULE: Address = address!("00000000000000000000000000000000000000b1");

    fn word(value: u64) -> Bytes {
        Bytes::from(U256::from(value).abi_encode())
    }

    fn call_of<C: SolCall>(call: &C) -> Bytes {
        call.abi_encode().into()
    }

    #[tokio::test(flavor = "current_thread")]
    async fn the_first_block_is_found_by_halving_the_history() {
        let chain = FixtureChain::new()
            .with_head(1, 10_000)
            .with_clock(1, 1_000_000, 12);
        // Block N is at 1_000_000 + 12 N, so 1_000_600 is block 50; one block earlier is 49.
        let found = first_block_at_or_after(&chain, 1, 1_000_600, 10_000)
            .await
            .unwrap();
        assert_eq!(found, 49);
        assert_eq!(
            first_block_at_or_after(&chain, 1, 0, 10_000).await.unwrap(),
            0
        );
        assert_eq!(
            first_block_at_or_after(&chain, 1, u64::MAX, 10_000)
                .await
                .unwrap(),
            9_999
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_long_history_is_searched_near_where_the_chain_pace_puts_the_time() {
        // A two-second chain as tall as Base Sepolia, and an item queued a day ago. Halving the
        // whole history takes over two dozen reads in a row, more than a request has time for.
        let head = 75_000_000;
        let chain = FixtureChain::new()
            .with_head(1, head)
            .with_clock(1, 1_000_000, 2);
        let day_ago = 1_000_000 + 2 * (head - 43_200);
        let found = first_block_at_or_after(&chain, 1, day_ago, head)
            .await
            .unwrap();
        assert_eq!(found, head - 43_200 - 1);
        assert!(
            chain.block_times_read() <= 12,
            "{}",
            chain.block_times_read()
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn the_scan_stops_once_every_queued_item_is_found() {
        // One item queued far behind the head: reading on to the head in small chunks would run
        // out of requests and leave the answer incomplete.
        let head = 1_000_000;
        let queued_at = 1_000_000 + 2 * 500_000;
        let added = ChainLog {
            address: MODULE,
            topics: vec![
                TransactionAdded::SIGNATURE_HASH,
                B256::from(U256::from(4)),
                B256::ZERO,
            ],
            data: Bytes::new(),
            block_number: 500_000,
            tx_hash: B256::repeat_byte(1),
            log_index: 0,
        };
        let chain = FixtureChain::new()
            .with_head(1, head)
            .with_clock(1, 1_000_000, 2)
            .with_call(
                1,
                MODULE,
                call_of(&txCreatedAtCall {
                    nonce: U256::from(4),
                }),
                word(queued_at),
            )
            .with_logs(1, vec![added]);
        let settings = ScanSettings {
            chunk_blocks: 10,
            budget: Duration::from_secs(5),
        };
        let found = find_items(
            &chain,
            1,
            MODULE,
            U256::from(4),
            U256::from(5),
            head,
            &settings,
        )
        .await
        .unwrap();
        assert_eq!(found.logs.len(), 1);
        assert!(found.complete);
        assert!(!found.more);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_time_deep_in_the_history_is_still_found() {
        let chain = FixtureChain::new()
            .with_head(1, 10_000)
            .with_clock(1, 1_000_000, 12);
        let found = first_block_at_or_after(&chain, 1, 1_000_000 + 12 * 1_234, 10_000)
            .await
            .unwrap();
        assert_eq!(found, 1_233);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_pruned_history_is_searched_from_the_first_kept_block() {
        let chain = FixtureChain::new()
            .with_head(1, 10_000)
            .with_clock(1, 1_000_000, 12)
            .pruned_below(1, 6_000);
        // Block 8000 is at 1_096_000; the search must not stop at the refused early half.
        let found = first_block_at_or_after(&chain, 1, 1_096_000, 10_000)
            .await
            .unwrap();
        assert_eq!(found, 7_999);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn counters_must_all_answer_with_one_word() {
        let chain = FixtureChain::new()
            .with_head(1, 100)
            .with_call(1, MODULE, call_of(&queueNonceCall {}), word(7))
            .with_call(1, MODULE, call_of(&txNonceCall {}), word(5))
            .with_call(1, MODULE, call_of(&txCooldownCall {}), word(172_800))
            .with_call(1, MODULE, call_of(&txExpirationCall {}), word(604_800));
        let counters = read_counters(&chain, 1, MODULE, 100).await.unwrap();
        assert_eq!(
            (
                counters.queue_nonce,
                counters.tx_nonce,
                counters.cooldown,
                counters.expiration
            ),
            (
                U256::from(7),
                U256::from(5),
                U256::from(172_800),
                U256::from(604_800)
            )
        );

        let short = FixtureChain::new().with_head(1, 100).with_call(
            1,
            MODULE,
            call_of(&queueNonceCall {}),
            Bytes::from(vec![1]),
        );
        assert!(read_counters(&short, 1, MODULE, 100).await.is_err());
    }
}
