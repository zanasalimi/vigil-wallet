//! `POST /v1/approvals`: the allowances one owner has granted on one chain, computed from logs
//! and forgotten. The owner's address lives in memory for the length of the request.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use alloy_primitives::{Address, B256, Bytes as EvmBytes, U256, address, keccak256};
use axum::Extension;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::Response;
use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use vigil_risk::tokens::TokenLists;

use crate::chain::{Chain, ChainError, ChainLog, LogFilter, head_is_fresh};
use crate::error::ApiError;
use crate::indexer::{IndexerError, Limits, LogIndexer};
use crate::request::{address as parse_address, decimal_u64, json_body, required, supported_chain};
use crate::respond::{self, Binding};
use crate::risk::{self, Assessed, Role};
use crate::time::rfc3339;
use crate::{AppState, RequestHash, ScanSettings};

const LIFETIME_SECS: u64 = 300;
/// Requests one call may make for logs, counting every split of an over-large range.
const MAX_LOG_REQUESTS: u32 = 256;
/// Upstream reads (code probes, storage, block times, Sourcify) one request may spend on
/// judging spenders. A spender costs up to `CALLS_PER_SPENDER`: a bisection over the chain's
/// history, its confirmation reads, the implementation slot and one Sourcify call.
const UPSTREAM_CALL_BUDGET: usize = 1_200;
const CALLS_PER_SPENDER: usize = 30;
/// Spenders whose risk one answer carries; the rest get no entry and the app treats them as
/// unchecked.
const MAX_CHECKED_SPENDERS: usize = UPSTREAM_CALL_BUDGET / CALLS_PER_SPENDER;
/// Spender lookups in flight at once, so one request cannot take the whole RPC rate limit.
const SPENDER_CONCURRENCY: usize = 8;
/// The largest answer, which the contract promises.
const MAX_RESPONSE_BYTES: usize = 256 * 1024;
/// Block times and spender lookups together, after the scan; they share one deadline.
const AUX_BUDGET: Duration = Duration::from_secs(3);
/// Everything one request may spend, kept under the server's ten-second request timeout so a
/// slow explorer cannot push the answer past it.
const REQUEST_BUDGET: Duration = Duration::from_secs(9);
/// More logs than this means the owner is too active for this endpoint; the app indexes
/// locally instead.
const MAX_LOGS: usize = 50_000;
const MAX_APPROVALS: usize = 1_000;
const MAX_ERC165_CHECKS: usize = 64;

const PERMIT2: Address = address!("000000000022D473030F116dDEE9F6B43aC78BA3");
/// `supportsInterface(0xd9b67a26)`, the ERC-1155 interface ID.
const SUPPORTS_ERC1155: [u8; 36] = {
    let mut call = [0_u8; 36];
    call[0] = 0x01;
    call[1] = 0xff;
    call[2] = 0xc9;
    call[3] = 0xa7;
    call[4] = 0xd9;
    call[5] = 0xb6;
    call[6] = 0x7a;
    call[7] = 0x26;
    call
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    chain_id: Option<String>,
    owner: Option<String>,
    from_block: Option<String>,
}

#[derive(Serialize)]
struct Body {
    approvals: Vec<ApprovalJson>,
    risk: Vec<RiskJson>,
    /// `false` when some spender has no entry in `risk`, because the request ran out of
    /// upstream budget or time.
    risk_complete: bool,
    to_block: String,
    head_block: String,
    has_more: bool,
}

#[derive(Serialize)]
struct ApprovalJson {
    token: String,
    spender: String,
    standard: &'static str,
    amount: Option<String>,
    token_id: Option<String>,
    block_number: String,
    /// When the allowance was granted; `null` when the block's time could not be read.
    approved_at: Option<String>,
    /// Whether the token is on the reviewed token list. Any contract can emit an `Approval`
    /// event with the owner as its topic, so a listed row is not proof the token is real, but
    /// an unlisted one is where the app warns. `null` for NFT standards, which the list does
    /// not cover.
    token_listed: Option<bool>,
}

/// The risk verdict of one spender, for display on the approvals screen.
#[derive(Serialize)]
struct RiskJson {
    spender: String,
    level: &'static str,
    kind: &'static str,
    reasons: Vec<&'static str>,
    source: &'static str,
    age_days: Option<u64>,
}

pub(crate) async fn approvals(
    State(state): State<AppState>,
    Extension(request): Extension<RequestHash>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    let parsed: Request = json_body(&headers, &body)?;
    let chain_id = supported_chain(
        required(parsed.chain_id.as_deref(), "chain_id")?,
        "chain_id",
    )?;
    let owner = parse_address(required(parsed.owner.as_deref(), "owner")?, "owner")?;
    let from_block = decimal_u64(
        required(parsed.from_block.as_deref(), "from_block")?,
        "from_block",
    )?;

    let request_deadline = tokio::time::Instant::now() + REQUEST_BUDGET;
    let chain = state.services.chain.as_ref();
    let head = chain.head(chain_id).await.map_err(unavailable)?;
    // A node serving an old snapshot would let the server sign a list that misses recent grants.
    let head_time = chain
        .block_time(chain_id, head)
        .await
        .map_err(unavailable)?;
    if !head_is_fresh(chain_id, head_time, state.now()) {
        return Err(ApiError::Unavailable);
    }
    let mut approvals = Vec::new();
    let mut risk = Vec::new();
    let mut risk_complete = true;
    let mut to_block = head;
    if from_block <= head {
        let scanned = scan(
            chain,
            chain_id,
            owner,
            Window {
                from_block,
                head,
                request_deadline,
            },
            &state.services.scan,
            state.services.indexer.as_deref(),
        )
        .await?;
        to_block = scanned.to_block;
        let mut logs = scanned.logs;
        logs.sort_by_key(|log| (log.block_number, log.log_index));
        let entries = fold(&logs, state.now());
        approvals = describe(chain, chain_id, head, entries).await?;
        let aux_deadline = tokio::time::Instant::now() + AUX_BUDGET;
        stamp_times(&state, chain_id, &mut approvals, aux_deadline).await;
        mark_listed(state.services.lookup.tokens(), chain_id, &mut approvals);
        (risk, risk_complete) =
            spender_risk(&state, chain_id, head, &approvals, aux_deadline).await;
    }
    let body = Body {
        approvals,
        risk,
        risk_complete,
        to_block: to_block.to_string(),
        head_block: head.to_string(),
        has_more: to_block < head,
    };
    // The app reads the chain before it shows a row, so an answer too large to be useful is
    // refused rather than trimmed into something that looks complete.
    let size = serde_json::to_vec(&body)
        .map_err(|_| ApiError::Internal)?
        .len();
    if size > MAX_RESPONSE_BYTES {
        return Err(ApiError::Unavailable);
    }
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

fn unavailable(_: ChainError) -> ApiError {
    ApiError::Unavailable
}

fn topic(address: Address) -> B256 {
    address.into_word()
}

/// The blocks one request reads and the instant by which the whole request must be answered.
#[derive(Clone, Copy)]
struct Window {
    from_block: u64,
    head: u64,
    request_deadline: tokio::time::Instant,
}

struct Scanned {
    logs: Vec<ChainLog>,
    /// The last block whose logs have all been read.
    to_block: u64,
}

/// How long the explorer gets for a whole indexed read, its height check included. The RPC
/// scan that follows a failure has its own time, not what this left over.
const INDEXER_PATIENCE: Duration = Duration::from_secs(5);
/// The RPC scan after an indexer attempt always gets at least this much, whatever the attempt
/// cost, so a slow explorer cannot turn into a fallback that starts with no time.
const MIN_RPC_BUDGET: Duration = Duration::from_secs(2);
/// A range the RPC can read in this many chunks is read there: the explorer is only for deep
/// backfill, where the RPC would run out of time, because every explorer answer is trust the
/// RPC does not ask for.
const RPC_COVERS_CHUNKS: u64 = 8;

/// How far below the head the explorer is trusted, in blocks: about ten minutes at each chain's
/// real block rate, which `block_time_secs` rounds up to whole seconds and so cannot give.
const fn indexer_margin_blocks(chain_id: u64) -> u64 {
    match chain_id {
        // Twelve-second blocks.
        1 | 11_155_111 => 50,
        // About a quarter of a second.
        42_161 | 421_614 => 2_400,
        // Two seconds.
        _ => 300,
    }
}

/// Reads the owner's history from the explorer when the chain has one: every event, from
/// `from_block` up to the highest block both the explorer has indexed and the margin allows.
/// Returns the logs and that block. `None` means "scan through the RPC", whatever the reason,
/// so a failing, lagging or odd explorer costs time and never completeness.
async fn indexed_history(
    indexer: &dyn LogIndexer,
    chain_id: u64,
    owner: Address,
    from_block: u64,
    head: u64,
    request_deadline: tokio::time::Instant,
) -> Option<(Vec<ChainLog>, u64)> {
    // The explorer gets what leaves room for the RPC fallback and the steps after the scan.
    let now = tokio::time::Instant::now();
    let deadline = (now + INDEXER_PATIENCE).min(
        request_deadline
            .checked_sub(MIN_RPC_BUDGET + AUX_BUDGET)
            .unwrap_or(now),
    );
    let read = async {
        // An explorer that has not indexed a block answers "nothing" for it, and the app
        // keeps this answer's end as its cursor, so the end is never past what it has read.
        let indexed = indexer.indexed_height(chain_id, deadline).await?;
        let ceiling = indexed.min(head.saturating_sub(indexer_margin_blocks(chain_id)));
        if from_block > ceiling {
            return Ok(None);
        }
        // Every event is the owner's first indexed argument, so the explorer is asked once for
        // the owner and keeps the wanted events; it does not need one call per event.
        let (token_events, permit2_events) = event_filters(owner, from_block, ceiling);
        let limits = Limits {
            deadline,
            max_logs: MAX_LOGS,
        };
        let logs = indexer
            .logs(chain_id, vec![token_events, permit2_events], limits)
            .await?;
        Ok::<_, IndexerError>(Some((logs, ceiling)))
    };
    match tokio::time::timeout_at(deadline, read).await {
        Ok(Ok(found)) => found,
        Ok(Err(error)) => {
            // Running out of time behind other callers repeats on the next page of the same
            // backfill, so the owner goes to the RPC for a minute instead.
            if error.is_contention() {
                indexer.pause(chain_id, owner);
            }
            tracing::info!(event = "indexer_fallback", chain_id, %error, "scanning through the RPC");
            None
        }
        Err(_) => {
            indexer.pause(chain_id, owner);
            tracing::info!(
                event = "indexer_fallback",
                chain_id,
                reason = "the whole indexed read passed its deadline",
                "the indexer was too slow; scanning through the RPC"
            );
            None
        }
    }
}

/// The two questions of a scan: token events by any emitter, and Permit2's own.
fn event_filters(owner: Address, from_block: u64, to_block: u64) -> (LogFilter, LogFilter) {
    let token_events = LogFilter {
        from_block,
        to_block,
        addresses: Vec::new(),
        topic0: vec![approval_topic(), approval_for_all_topic()],
        topic1: Some(topic(owner)),
    };
    let permit2_events = LogFilter {
        addresses: vec![PERMIT2],
        topic0: vec![permit2_approval_topic(), permit2_permit_topic()],
        ..token_events.clone()
    };
    (token_events, permit2_events)
}

/// Reads the owner's logs: the history from the explorer when there is one, then forward in
/// chunks of `settings.chunk_blocks`, which fit what a free RPC plan answers, until the head or
/// the time budget is reached. The first chunk failing is an error; a later one ending the scan
/// early is not, because the caller continues from `to_block`.
async fn scan(
    chain: &dyn Chain,
    chain_id: u64,
    owner: Address,
    window: Window,
    settings: &ScanSettings,
    indexer: Option<&dyn LogIndexer>,
) -> Result<Scanned, ApiError> {
    let Window {
        from_block,
        head,
        request_deadline,
    } = window;
    let mut deadline = tokio::time::Instant::now() + settings.budget;
    let (token_events, permit2_events) = event_filters(owner, from_block, head);
    let chunk = settings.chunk_blocks.max(1);
    let mut budget = MAX_LOG_REQUESTS;
    let mut logs: Vec<ChainLog> = Vec::new();
    let mut next = from_block;
    let mut to_block = from_block.saturating_sub(1);
    let deep = head.saturating_sub(from_block) > chunk.saturating_mul(RPC_COVERS_CHUNKS);
    // A deep range the explorer was meant to serve but did not. The RPC reads it only if it
    // can finish within the budget: a short page that ends far below the head would send the
    // app crawling from genesis, one request per few hundred blocks, and never arrive. A range
    // that starts inside the explorer's margin is the RPC's own, however long, and the crawl
    // through it is bounded by that margin.
    let mut must_finish = false;
    if let Some(indexer) = indexer.filter(|i| deep && i.covers(chain_id)) {
        must_finish = head.saturating_sub(from_block) > indexer_margin_blocks(chain_id);
        let history = if indexer.paused(chain_id, owner) {
            None
        } else {
            let history =
                indexed_history(indexer, chain_id, owner, from_block, head, request_deadline).await;
            deadline = deadline.max(tokio::time::Instant::now() + MIN_RPC_BUDGET);
            history
        };
        if let Some((history, ceiling)) = history {
            must_finish = false;
            if history.len() > MAX_LOGS {
                return Err(ApiError::Unavailable);
            }
            logs = history;
            to_block = ceiling;
            next = ceiling.saturating_add(1);
        }
    }
    while next <= head {
        let end = next.saturating_add(chunk - 1).min(head);
        let mut got = Vec::new();
        for events in [&token_events, &permit2_events] {
            let range = LogFilter {
                from_block: next,
                to_block: end,
                ..events.clone()
            };
            match collect(chain, chain_id, &range, &mut budget).await {
                Ok(part) => got.extend(part),
                Err(error) if to_block < from_block => return Err(error),
                Err(_) if must_finish => return Err(ApiError::Unavailable),
                Err(_) => return Ok(Scanned { logs, to_block }),
            }
        }
        logs.extend(got);
        if logs.len() > MAX_LOGS {
            return Err(ApiError::Unavailable);
        }
        to_block = end;
        next = end.saturating_add(1);
        if tokio::time::Instant::now() >= deadline {
            break;
        }
    }
    if must_finish && to_block < head {
        return Err(ApiError::Unavailable);
    }
    Ok(Scanned { logs, to_block })
}

/// Fills in when each allowance was granted. A block whose time is not read in time leaves
/// `approved_at` empty; the allowance is still listed.
async fn stamp_times(
    state: &AppState,
    chain_id: u64,
    approvals: &mut [ApprovalJson],
    deadline: tokio::time::Instant,
) {
    let mut blocks: Vec<u64> = approvals
        .iter()
        .filter_map(|a| a.block_number.parse().ok())
        .collect();
    blocks.sort_unstable();
    blocks.dedup();
    let mut tasks = JoinSet::new();
    for block in blocks {
        let chain = Arc::clone(&state.services.chain);
        tasks.spawn(async move { (block, chain.block_time(chain_id, block).await) });
    }
    let mut times = BTreeMap::new();
    let _ = tokio::time::timeout_at(deadline, async {
        while let Some(done) = tasks.join_next().await {
            if let Ok((block, Ok(time))) = done {
                times.insert(block, time);
            }
        }
    })
    .await;
    for approval in approvals {
        approval.approved_at = approval
            .block_number
            .parse()
            .ok()
            .and_then(|block: u64| times.get(&block))
            .map(|time| rfc3339(*time));
    }
}

/// Rows for tokens the reviewed list covers are marked listed or not.
fn mark_listed(lists: &TokenLists, chain_id: u64, approvals: &mut [ApprovalJson]) {
    for approval in approvals {
        if matches!(approval.standard, "erc20" | "permit2")
            && let Ok(token) = approval.token.parse::<Address>()
        {
            approval.token_listed = Some(lists.get(chain_id, token).is_some());
        }
    }
}

const fn spenders_within_budget(spenders: usize) -> usize {
    if spenders < MAX_CHECKED_SPENDERS {
        spenders
    } else {
        MAX_CHECKED_SPENDERS
    }
}

/// Runs `jobs` with at most `limit` in flight and returns what finished within `deadline`;
/// the rest are cancelled.
async fn run_bounded<T, F>(jobs: Vec<F>, limit: usize, deadline: Duration) -> Vec<T>
where
    T: Send + 'static,
    F: std::future::Future<Output = T> + Send + 'static,
{
    let permits = Arc::new(Semaphore::new(limit.max(1)));
    let mut tasks = JoinSet::new();
    for job in jobs {
        let permits = Arc::clone(&permits);
        tasks.spawn(async move {
            // The semaphore is never closed, so acquiring cannot fail; if it ever did, the
            // job is skipped, which only leaves a spender unchecked.
            let _permit = permits.acquire_owned().await.ok()?;
            Some(job.await)
        });
    }
    let mut done = Vec::new();
    let _ = tokio::time::timeout(deadline, async {
        while let Some(finished) = tasks.join_next().await {
            if let Ok(Some(value)) = finished {
                done.push(value);
            }
        }
    })
    .await;
    done
}

/// Distinct spenders, the one with the most recent grant first. A fresh drainer is the one a
/// budget must not leave unchecked, so it cannot sit behind older allowances. Spenders granted
/// in the same block keep the order the rows came in.
fn spenders_newest_first(approvals: &[ApprovalJson]) -> Vec<Address> {
    let mut latest: Vec<(Address, u64)> = Vec::new();
    for approval in approvals {
        let Ok(spender) = approval.spender.parse::<Address>() else {
            continue;
        };
        let block = approval.block_number.parse::<u64>().unwrap_or(0);
        match latest.iter_mut().find(|(known, _)| *known == spender) {
            Some((_, seen)) => *seen = (*seen).max(block),
            None => latest.push((spender, block)),
        }
    }
    latest.sort_by_key(|(_, block)| std::cmp::Reverse(*block));
    latest.into_iter().map(|(spender, _)| spender).collect()
}

/// The risk of each distinct spender the request's budget covers, newest grant first,
/// and whether every spender got one. A spender beyond the budget or not read in time has no
/// entry, which the app shows as unchecked.
async fn spender_risk(
    state: &AppState,
    chain_id: u64,
    head: u64,
    approvals: &[ApprovalJson],
    deadline: tokio::time::Instant,
) -> (Vec<RiskJson>, bool) {
    let mut spenders = spenders_newest_first(approvals);
    let total = spenders.len();
    spenders.truncate(spenders_within_budget(total));
    let now = state.now();
    let jobs: Vec<_> = spenders
        .into_iter()
        .map(|spender| {
            let chain = Arc::clone(&state.services.chain);
            let lookup = state.services.lookup.clone();
            let store = state.store();
            async move {
                risk::assess_with(
                    &lookup,
                    chain.as_ref(),
                    &store,
                    chain_id,
                    spender,
                    Role::Spender,
                    head,
                    now,
                )
                .await
                .map(|assessed| (spender, assessed))
            }
        })
        .collect();
    let found: BTreeMap<Address, Assessed> = run_bounded(
        jobs,
        SPENDER_CONCURRENCY,
        deadline.saturating_duration_since(tokio::time::Instant::now()),
    )
    .await
    .into_iter()
    .filter_map(Result::ok)
    .collect();
    let complete = found.len() == total;
    let entries = found
        .into_iter()
        .map(|(spender, assessed)| RiskJson {
            spender: spender.to_checksum(None),
            level: risk::level_name(assessed.verdict.level),
            kind: risk::kind_name(assessed.read.observed.kind),
            reasons: assessed
                .verdict
                .reasons
                .iter()
                .map(|reason| reason.code.as_str())
                .collect(),
            source: risk::source_name(assessed.read.source),
            age_days: risk::age_days(&assessed.read, now),
        })
        .collect();
    (entries, complete)
}

/// Asks for the whole range and halves it whenever the node says it is too large.
async fn collect(
    chain: &dyn Chain,
    chain_id: u64,
    filter: &LogFilter,
    budget: &mut u32,
) -> Result<Vec<ChainLog>, ApiError> {
    let mut ranges = vec![(filter.from_block, filter.to_block)];
    let mut out = Vec::new();
    while let Some((from, to)) = ranges.pop() {
        *budget = budget.checked_sub(1).ok_or(ApiError::Unavailable)?;
        let attempt = LogFilter {
            from_block: from,
            to_block: to,
            ..filter.clone()
        };
        match chain.logs(chain_id, attempt).await {
            Ok(logs) => out.extend(logs),
            Err(ChainError::RangeTooLarge) if to > from => {
                let middle = from + (to - from) / 2;
                ranges.push((middle + 1, to));
                ranges.push((from, middle));
            }
            Err(_) => return Err(ApiError::Unavailable),
        }
    }
    Ok(out)
}

fn approval_topic() -> B256 {
    keccak256(b"Approval(address,address,uint256)")
}

fn approval_for_all_topic() -> B256 {
    keccak256(b"ApprovalForAll(address,address,bool)")
}

fn permit2_approval_topic() -> B256 {
    keccak256(b"Approval(address,address,address,uint160,uint48)")
}

fn permit2_permit_topic() -> B256 {
    keccak256(b"Permit(address,address,address,uint160,uint48,uint48)")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Erc20 { token: Address, spender: Address },
    Erc721 { token: Address, token_id: U256 },
    All { token: Address, operator: Address },
    Permit2 { token: Address, spender: Address },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Entry {
    key: Key,
    /// The spender; for a single ERC-721 approval, the approved address.
    spender: Address,
    amount: Option<U256>,
    block_number: u64,
}

fn word(data: &[u8], index: usize) -> Option<U256> {
    let start = index.checked_mul(32)?;
    data.get(start..start.checked_add(32)?)
        .map(U256::from_be_slice)
}

fn topic_address(topic: &B256) -> Address {
    Address::from_word(*topic)
}

/// The allowances still in force after `logs`, which must be in chain order. A later event
/// for the same allowance replaces an earlier one, and a zero removes it.
fn fold(logs: &[ChainLog], now: u64) -> Vec<Entry> {
    let approval = approval_topic();
    let for_all = approval_for_all_topic();
    let permit2_approval = permit2_approval_topic();
    let permit2_permit = permit2_permit_topic();
    let mut live: BTreeMap<Key, Entry> = BTreeMap::new();

    for log in logs {
        let Some(topic0) = log.topics.first() else {
            continue;
        };
        let at = |index: usize| log.topics.get(index).map(topic_address);
        let update = if log.address == PERMIT2
            && (*topic0 == permit2_approval || *topic0 == permit2_permit)
        {
            // Permit2: owner, token and spender are indexed; amount and expiry are the first
            // two data words. An expired allowance grants nothing.
            match (
                log.topics.len(),
                at(2),
                at(3),
                word(&log.data, 0),
                word(&log.data, 1),
            ) {
                (4, Some(token), Some(spender), Some(amount), Some(expiry)) => {
                    let expired = expiry != U256::ZERO && expiry <= U256::from(now);
                    Some((
                        Key::Permit2 { token, spender },
                        spender,
                        Some(amount),
                        amount != U256::ZERO && !expired,
                    ))
                }
                _ => None,
            }
        } else if *topic0 == approval && log.address != PERMIT2 {
            match (log.topics.len(), at(2)) {
                // ERC-20: the amount is data.
                (3, Some(spender)) => word(&log.data, 0).map(|amount| {
                    (
                        Key::Erc20 {
                            token: log.address,
                            spender,
                        },
                        spender,
                        Some(amount),
                        amount != U256::ZERO,
                    )
                }),
                // ERC-721: the token ID is indexed.
                (4, Some(approved)) => log.topics.get(3).map(|id| {
                    (
                        Key::Erc721 {
                            token: log.address,
                            token_id: U256::from_be_bytes(id.0),
                        },
                        approved,
                        None,
                        approved != Address::ZERO,
                    )
                }),
                _ => None,
            }
        } else if *topic0 == for_all && log.topics.len() == 3 {
            at(2).and_then(|operator| {
                word(&log.data, 0).map(|approved| {
                    (
                        Key::All {
                            token: log.address,
                            operator,
                        },
                        operator,
                        None,
                        approved != U256::ZERO,
                    )
                })
            })
        } else {
            None
        };
        if let Some((key, spender, amount, granted)) = update {
            if granted {
                live.insert(
                    key,
                    Entry {
                        key,
                        spender,
                        amount,
                        block_number: log.block_number,
                    },
                );
            } else {
                live.remove(&key);
            }
        }
    }

    let mut entries: Vec<Entry> = live.into_values().collect();
    entries.sort_by_key(|entry| entry.block_number);
    entries
}

async fn describe(
    chain: &dyn Chain,
    chain_id: u64,
    head: u64,
    entries: Vec<Entry>,
) -> Result<Vec<ApprovalJson>, ApiError> {
    if entries.len() > MAX_APPROVALS {
        return Err(ApiError::Unavailable);
    }
    // ERC-721 and ERC-1155 emit the same `ApprovalForAll`, so the token itself is asked.
    let mut erc1155 = BTreeMap::new();
    for entry in &entries {
        if let Key::All { token, .. } = entry.key
            && !erc1155.contains_key(&token)
        {
            if erc1155.len() >= MAX_ERC165_CHECKS {
                return Err(ApiError::Unavailable);
            }
            erc1155.insert(token, supports_erc1155(chain, chain_id, token, head).await?);
        }
    }

    Ok(entries
        .into_iter()
        .map(|entry| {
            let (token, standard, token_id) = match entry.key {
                Key::Erc20 { token, .. } => (token, "erc20", None),
                Key::Erc721 { token, token_id } => (token, "erc721", Some(token_id)),
                Key::All { token, .. } => {
                    let standard = if erc1155.get(&token) == Some(&true) {
                        "erc1155_all"
                    } else {
                        "erc721_all"
                    };
                    (token, standard, None)
                }
                Key::Permit2 { token, .. } => (token, "permit2", None),
            };
            ApprovalJson {
                token: token.to_checksum(None),
                spender: entry.spender.to_checksum(None),
                standard,
                amount: entry.amount.map(|amount| amount.to_string()),
                token_id: token_id.map(|id| id.to_string()),
                block_number: entry.block_number.to_string(),
                approved_at: None,
                token_listed: None,
            }
        })
        .collect())
}

async fn supports_erc1155(
    chain: &dyn Chain,
    chain_id: u64,
    token: Address,
    block: u64,
) -> Result<bool, ApiError> {
    match chain
        .call(
            chain_id,
            token,
            EvmBytes::from(SUPPORTS_ERC1155.to_vec()),
            block,
        )
        .await
    {
        Ok(answer) => Ok(answer.len() == 32
            && answer.last() == Some(&1)
            && answer.iter().take(31).all(|b| *b == 0)),
        // A token that reverts has no ERC-165, so it is not an ERC-1155.
        Err(ChainError::Rejected) => Ok(false),
        Err(_) => Err(ApiError::Unavailable),
    }
}

#[cfg(test)]
mod tests {
    use alloy_primitives::address;

    use super::*;
    use crate::indexer::{Cause, IndexerError};

    const OWNER: Address = address!("00000000000000000000000000000000000a11ce");
    const TOKEN: Address = address!("0000000000000000000000000000000000007070");
    const SPENDER: Address = address!("000000000000000000000000000000000000c0de");
    const OTHER: Address = address!("000000000000000000000000000000000000beef");

    fn log(address: Address, topics: Vec<B256>, data: Vec<u8>, block: u64, index: u64) -> ChainLog {
        ChainLog {
            address,
            topics,
            data: data.into(),
            block_number: block,
            log_index: index,
            tx_hash: B256::ZERO,
        }
    }

    fn erc20(spender: Address, amount: u64, block: u64) -> ChainLog {
        log(
            TOKEN,
            vec![approval_topic(), topic(OWNER), topic(spender)],
            U256::from(amount).to_be_bytes::<32>().to_vec(),
            block,
            0,
        )
    }

    fn row(token: Address, standard: &'static str) -> ApprovalJson {
        ApprovalJson {
            token: token.to_checksum(None),
            spender: SPENDER.to_checksum(None),
            standard,
            amount: None,
            token_id: None,
            block_number: "1".to_owned(),
            approved_at: None,
            token_listed: None,
        }
    }

    const HEAD: u64 = 10_000;

    struct FakeIndexer {
        answer: Result<Vec<ChainLog>, IndexerError>,
        height: Result<u64, IndexerError>,
        stall: bool,
        covered: bool,
        asked: std::sync::Mutex<Vec<LogFilter>>,
        paused: std::sync::Mutex<bool>,
        heights_asked: std::sync::Mutex<u32>,
    }

    impl FakeIndexer {
        fn answering(answer: Result<Vec<ChainLog>, IndexerError>) -> Self {
            Self {
                answer,
                // Fully indexed: the margin, not the explorer, sets the ceiling.
                height: Ok(HEAD),
                stall: false,
                covered: true,
                asked: std::sync::Mutex::default(),
                paused: std::sync::Mutex::default(),
                heights_asked: std::sync::Mutex::default(),
            }
        }

        fn indexed_to(mut self, height: Result<u64, IndexerError>) -> Self {
            self.height = height;
            self
        }

        fn asked(&self) -> Vec<LogFilter> {
            self.asked.lock().unwrap().clone()
        }
    }

    impl LogIndexer for FakeIndexer {
        fn covers(&self, _: u64) -> bool {
            self.covered
        }

        fn paused(&self, _: u64, _: Address) -> bool {
            *self.paused.lock().unwrap()
        }

        fn pause(&self, _: u64, _: Address) {
            *self.paused.lock().unwrap() = true;
        }

        fn indexed_height(
            &self,
            _: u64,
            _: tokio::time::Instant,
        ) -> crate::chain::BoxFuture<'_, Result<u64, IndexerError>> {
            *self.heights_asked.lock().unwrap() += 1;
            Box::pin(async move { self.height })
        }

        fn logs(
            &self,
            _: u64,
            filters: Vec<LogFilter>,
            _: Limits,
        ) -> crate::chain::BoxFuture<'_, Result<Vec<ChainLog>, IndexerError>> {
            self.asked.lock().unwrap().extend(filters);
            Box::pin(async move {
                if self.stall {
                    std::future::pending::<()>().await;
                }
                self.answer.clone()
            })
        }
    }

    const CHUNK: u64 = 100;

    async fn run_scan(
        chain_logs: Vec<ChainLog>,
        indexer: Option<&FakeIndexer>,
        from_block: u64,
    ) -> Result<Scanned, ApiError> {
        let chain = crate::chain::FixtureChain::new()
            .with_head(1, HEAD)
            .with_logs(1, chain_logs);
        let settings = ScanSettings {
            chunk_blocks: CHUNK,
            budget: Duration::from_secs(5),
        };
        scan(
            &chain,
            1,
            OWNER,
            Window {
                from_block,
                head: HEAD,
                request_deadline: tokio::time::Instant::now() + REQUEST_BUDGET,
            },
            &settings,
            indexer.map(|i| i as &dyn LogIndexer),
        )
        .await
    }

    fn blocks(scanned: &Scanned) -> Vec<u64> {
        let mut found: Vec<u64> = scanned.logs.iter().map(|l| l.block_number).collect();
        found.sort_unstable();
        found
    }

    #[tokio::test]
    async fn the_indexer_serves_the_history_and_the_rpc_the_recent_blocks() {
        let indexer = FakeIndexer::answering(Ok(vec![erc20(SPENDER, 5, 500)]));
        // The node holds only the recent grant, so block 500 can only have come from the indexer.
        let scanned = run_scan(vec![erc20(OTHER, 7, 9_990)], Some(&indexer), 0)
            .await
            .unwrap();
        assert_eq!(blocks(&scanned), [500, 9_990]);
        assert_eq!(scanned.to_block, HEAD);
        let asked = indexer.asked();
        assert_eq!(asked.len(), 2, "token events and Permit2's, one question");
        assert!(asked.iter().all(|f| f.to_block == 9_950));
        assert_eq!(asked.iter().map(|f| f.topic0.len()).sum::<usize>(), 4);
        assert_eq!(asked.iter().filter(|f| f.addresses == [PERMIT2]).count(), 1);
    }

    #[tokio::test]
    async fn an_empty_indexed_history_is_a_complete_one() {
        let indexer = FakeIndexer::answering(Ok(Vec::new()));
        let scanned = run_scan(vec![erc20(SPENDER, 5, 500)], Some(&indexer), 0)
            .await
            .unwrap();
        assert!(scanned.logs.is_empty());
        assert_eq!(scanned.to_block, HEAD);
    }

    #[tokio::test]
    async fn a_lagging_explorer_is_trusted_only_up_to_what_it_has_indexed() {
        // Indexed to 5,000 while the head is 10,000: the grant at 7,000 sits in the gap the
        // explorer would have called empty, so the RPC must read it.
        let indexer = FakeIndexer::answering(Ok(Vec::new())).indexed_to(Ok(5_000));
        let scanned = run_scan(vec![erc20(SPENDER, 5, 7_000)], Some(&indexer), 0)
            .await
            .unwrap();
        assert_eq!(blocks(&scanned), [7_000]);
        assert_eq!(scanned.to_block, HEAD);
        assert!(indexer.asked().iter().all(|f| f.to_block == 5_000));
    }

    #[tokio::test]
    async fn an_explorer_claiming_to_be_ahead_is_capped_by_the_margin() {
        let indexer = FakeIndexer::answering(Ok(Vec::new())).indexed_to(Ok(HEAD * 10));
        run_scan(Vec::new(), Some(&indexer), 0).await.unwrap();
        assert!(indexer.asked().iter().all(|f| f.to_block == 9_950));
    }

    #[tokio::test]
    async fn an_explorer_behind_the_start_is_not_asked_for_logs() {
        let indexer = FakeIndexer::answering(Ok(Vec::new())).indexed_to(Ok(100));
        let scanned = run_scan(vec![erc20(SPENDER, 5, 500)], Some(&indexer), 400)
            .await
            .unwrap();
        assert!(indexer.asked().is_empty());
        assert_eq!(blocks(&scanned), [500]);
    }

    #[tokio::test]
    async fn an_explorer_that_cannot_say_how_far_it_has_read_is_not_trusted() {
        let chain_logs = vec![erc20(SPENDER, 5, 500)];
        for failure in [
            IndexerError::Malformed,
            IndexerError::Unavailable(Cause::Timeout),
        ] {
            let indexer = FakeIndexer::answering(Ok(Vec::new())).indexed_to(Err(failure));
            let scanned = run_scan(chain_logs.clone(), Some(&indexer), 0)
                .await
                .unwrap();
            assert!(indexer.asked().is_empty(), "{failure:?}");
            assert_eq!(blocks(&scanned), [500]);
        }
    }

    #[tokio::test]
    async fn every_indexer_failure_falls_back_to_the_full_rpc_scan() {
        let chain_logs = vec![erc20(SPENDER, 5, 500), erc20(OTHER, 7, 9_990)];
        for failure in [
            IndexerError::Unavailable(Cause::Timeout),
            IndexerError::RateLimited,
            IndexerError::Malformed,
            IndexerError::Rejected,
        ] {
            let indexer = FakeIndexer::answering(Err(failure));
            let scanned = run_scan(chain_logs.clone(), Some(&indexer), 0)
                .await
                .unwrap();
            assert_eq!(blocks(&scanned), [500, 9_990], "{failure:?}");
            assert_eq!(scanned.to_block, HEAD);
        }
    }

    #[tokio::test]
    async fn running_out_of_time_behind_others_pauses_the_owner_but_other_failures_do_not() {
        let chain_logs = vec![erc20(SPENDER, 5, 500)];
        for (failure, pauses) in [
            (IndexerError::Unavailable(Cause::GateDeadline), true),
            (IndexerError::Unavailable(Cause::PermitWait), true),
            (IndexerError::Unavailable(Cause::Deadline), true),
            (IndexerError::Unavailable(Cause::QueryRefused), false),
            (
                IndexerError::Unavailable(Cause::PageFilledByOneBlock),
                false,
            ),
            (IndexerError::Malformed, false),
            (IndexerError::RateLimited, false),
        ] {
            let indexer = FakeIndexer::answering(Err(failure));
            let scanned = run_scan(chain_logs.clone(), Some(&indexer), 0)
                .await
                .unwrap();
            assert_eq!(blocks(&scanned), [500], "{failure:?}");
            assert_eq!(*indexer.paused.lock().unwrap(), pauses, "{failure:?}");
        }
    }

    #[tokio::test]
    async fn a_paused_owner_goes_straight_to_the_rpc() {
        let indexer = FakeIndexer::answering(Ok(vec![erc20(SPENDER, 5, 500)]));
        *indexer.paused.lock().unwrap() = true;
        let scanned = run_scan(vec![erc20(OTHER, 7, 9_990)], Some(&indexer), 0)
            .await
            .unwrap();
        assert!(indexer.asked().is_empty());
        assert_eq!(
            *indexer.heights_asked.lock().unwrap(),
            0,
            "not even its height"
        );
        assert_eq!(blocks(&scanned), [9_990]);
        assert_eq!(scanned.to_block, HEAD);
    }

    #[tokio::test(start_paused = true)]
    async fn a_stalled_indexer_pauses_the_owner() {
        let mut indexer = FakeIndexer::answering(Ok(Vec::new()));
        indexer.stall = true;
        run_scan(Vec::new(), Some(&indexer), 0).await.unwrap();
        assert!(*indexer.paused.lock().unwrap());
    }

    #[tokio::test(start_paused = true)]
    async fn a_stalled_indexer_is_given_up_on_and_the_rpc_still_gets_time() {
        let mut indexer = FakeIndexer::answering(Ok(Vec::new()));
        indexer.stall = true;
        let scanned = run_scan(vec![erc20(SPENDER, 5, 500)], Some(&indexer), 0)
            .await
            .unwrap();
        assert_eq!(blocks(&scanned), [500]);
        // The indexer used the whole of the scan budget; a fresh one lets the fallback finish.
        assert_eq!(scanned.to_block, HEAD);
    }

    #[tokio::test(start_paused = true)]
    async fn the_indexer_is_given_only_what_leaves_room_for_the_rest_of_the_request() {
        let mut indexer = FakeIndexer::answering(Ok(Vec::new()));
        indexer.stall = true;
        let chain = crate::chain::FixtureChain::new().with_head(1, HEAD);
        let settings = ScanSettings {
            chunk_blocks: CHUNK,
            budget: Duration::from_secs(5),
        };
        let started = tokio::time::Instant::now();
        // One second of the request is spent already, so the explorer has what the fallback
        // and the aux steps leave: 9 - 1 - 2 - 3 = 3 seconds.
        let request_deadline = started + REQUEST_BUDGET - Duration::from_secs(1);
        let scanned = scan(
            &chain,
            1,
            OWNER,
            Window {
                from_block: 0,
                head: HEAD,
                request_deadline,
            },
            &settings,
            Some(&indexer as &dyn LogIndexer),
        )
        .await
        .unwrap();
        assert_eq!(scanned.to_block, HEAD);
        let spent = started.elapsed();
        assert!(
            spent <= Duration::from_secs(3) + Duration::from_millis(50),
            "{spent:?}"
        );
    }

    #[tokio::test]
    async fn without_an_indexer_for_the_chain_the_scan_is_unchanged() {
        let mut indexer = FakeIndexer::answering(Ok(Vec::new()));
        indexer.covered = false;
        let chain_logs = vec![erc20(SPENDER, 5, 500)];
        let with = run_scan(chain_logs.clone(), Some(&indexer), 0)
            .await
            .unwrap();
        let without = run_scan(chain_logs, None, 0).await.unwrap();
        assert!(indexer.asked().is_empty());
        assert_eq!(blocks(&with), blocks(&without));
        assert_eq!(with.to_block, without.to_block);
    }

    #[tokio::test]
    async fn the_indexer_is_only_for_ranges_the_rpc_cannot_cover() {
        // Eight chunks of 100 blocks is the most the RPC is trusted to cover on its own.
        for (from_block, asked) in [(9_951, false), (9_200, false), (9_199, true), (0, true)] {
            let indexer = FakeIndexer::answering(Ok(Vec::new()));
            let scanned = run_scan(vec![erc20(SPENDER, 5, 9_990)], Some(&indexer), from_block)
                .await
                .unwrap();
            assert_eq!(!indexer.asked().is_empty(), asked, "from {from_block}");
            assert_eq!(*indexer.heights_asked.lock().unwrap() > 0, asked);
            assert_eq!(blocks(&scanned), [9_990]);
        }
    }

    async fn run_scan_with_budget(
        indexer: Option<&FakeIndexer>,
        budget: Duration,
    ) -> Result<Scanned, ApiError> {
        run_scan_from(1, 0, indexer, budget).await
    }

    async fn run_scan_from(
        chain_id: u64,
        from_block: u64,
        indexer: Option<&FakeIndexer>,
        budget: Duration,
    ) -> Result<Scanned, ApiError> {
        let chain = crate::chain::FixtureChain::new().with_head(chain_id, HEAD);
        // Small chunks put the head beyond the request limit of one scan, as a first load
        // from genesis is on a real chain.
        let settings = ScanSettings {
            chunk_blocks: 10,
            budget,
        };
        scan(
            &chain,
            chain_id,
            OWNER,
            Window {
                from_block,
                head: HEAD,
                request_deadline: tokio::time::Instant::now() + REQUEST_BUDGET,
            },
            &settings,
            indexer.map(|i| i as &dyn LogIndexer),
        )
        .await
    }

    #[tokio::test]
    async fn a_deep_range_the_rpc_cannot_finish_after_an_indexer_failure_is_unavailable() {
        let indexer = FakeIndexer::answering(Err(IndexerError::RateLimited));
        let outcome = run_scan_with_budget(Some(&indexer), Duration::from_secs(5)).await;
        assert!(matches!(outcome, Err(ApiError::Unavailable)));
    }

    #[tokio::test]
    async fn a_deep_range_for_a_paused_owner_the_rpc_cannot_finish_is_unavailable() {
        let indexer = FakeIndexer::answering(Ok(Vec::new()));
        *indexer.paused.lock().unwrap() = true;
        let outcome = run_scan_with_budget(Some(&indexer), Duration::from_secs(5)).await;
        assert!(matches!(outcome, Err(ApiError::Unavailable)));
    }

    #[tokio::test]
    async fn a_range_inside_the_explorers_margin_may_end_short_of_the_head() {
        // Two thousand quarter-second blocks: too many for the RPC in one request, yet all of
        // them newer than the explorer is trusted with, so it has nothing to add and a short
        // page is the only honest answer. The next request carries on from its end.
        let indexer = FakeIndexer::answering(Ok(Vec::new()));
        let scanned = run_scan_from(
            421_614,
            HEAD - 2_000,
            Some(&indexer),
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert!(scanned.to_block >= HEAD - 2_000 && scanned.to_block < HEAD);
    }

    #[tokio::test]
    async fn without_an_indexer_a_short_page_is_still_an_honest_partial_answer() {
        let scanned = run_scan_with_budget(None, Duration::from_secs(5))
            .await
            .unwrap();
        assert!(scanned.to_block < HEAD);
    }

    #[tokio::test]
    async fn an_indexed_history_over_the_log_limit_is_unavailable() {
        let many: Vec<ChainLog> = (0..=MAX_LOGS as u64)
            .map(|n| erc20(SPENDER, 1, n))
            .collect();
        let indexer = FakeIndexer::answering(Ok(many));
        let outcome = run_scan(Vec::new(), Some(&indexer), 0).await;
        assert!(matches!(outcome, Err(ApiError::Unavailable)));
    }

    #[test]
    fn the_margin_follows_each_chains_real_block_rate() {
        // About ten minutes: twelve-second, two-second and quarter-second blocks.
        assert_eq!(indexer_margin_blocks(11_155_111), 50);
        assert_eq!(indexer_margin_blocks(84_532), 300);
        assert_eq!(indexer_margin_blocks(421_614), 2_400);
    }

    #[test]
    fn fungible_tokens_are_marked_listed_or_not_and_nfts_are_left_unmarked() {
        let lists = TokenLists::from_json(&format!(
            r#"{{"tokens":[{{"chain_id":1,"address":"{TOKEN}","symbol":"TKN","decimals":18}}]}}"#
        ))
        .unwrap();
        let mut rows = vec![
            row(TOKEN, "erc20"),
            row(OTHER, "erc20"),
            row(TOKEN, "permit2"),
            row(OTHER, "permit2"),
            row(OTHER, "erc721"),
            row(OTHER, "erc1155_all"),
        ];
        mark_listed(&lists, 1, &mut rows);
        let marks: Vec<Option<bool>> = rows.iter().map(|r| r.token_listed).collect();
        assert_eq!(
            marks,
            [Some(true), Some(false), Some(true), Some(false), None, None]
        );
        mark_listed(&lists, 10, &mut rows);
        assert_eq!(rows[0].token_listed, Some(false), "listing is per chain");
    }

    #[test]
    fn the_budget_goes_to_the_newest_grants_first() {
        let spender = |n: u8| Address::repeat_byte(n);
        let granted = |n: u8, block: u64| ApprovalJson {
            spender: spender(n).to_checksum(None),
            block_number: block.to_string(),
            ..row(TOKEN, "erc20")
        };
        // Spender 1 has an old and a recent grant, so it ranks by the recent one.
        let rows = [
            granted(1, 10),
            granted(2, 50),
            granted(3, 30),
            granted(1, 40),
        ];
        assert_eq!(
            spenders_newest_first(&rows),
            vec![spender(2), spender(1), spender(3)]
        );
        let many: Vec<_> = (1..=MAX_CHECKED_SPENDERS as u64 + 5)
            .map(|n| granted(u8::try_from(n).unwrap(), n))
            .collect();
        let mut order = spenders_newest_first(&many);
        order.truncate(spenders_within_budget(order.len()));
        assert!(order.contains(&spender(u8::try_from(MAX_CHECKED_SPENDERS + 5).unwrap())));
        assert!(!order.contains(&spender(1)));
    }

    #[test]
    fn the_budget_covers_a_fixed_number_of_spenders() {
        assert_eq!(spenders_within_budget(0), 0);
        assert_eq!(spenders_within_budget(3), 3);
        assert_eq!(spenders_within_budget(10_000), MAX_CHECKED_SPENDERS);
        assert_eq!(MAX_CHECKED_SPENDERS, 40);
    }

    #[tokio::test(start_paused = true)]
    async fn no_more_lookups_run_at_once_than_the_limit() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let running = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let jobs: Vec<_> = (0..30)
            .map(|index| {
                let (running, peak) = (Arc::clone(&running), Arc::clone(&peak));
                async move {
                    let now = running.fetch_add(1, Ordering::SeqCst) + 1;
                    peak.fetch_max(now, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(10)).await;
                    running.fetch_sub(1, Ordering::SeqCst);
                    index
                }
            })
            .collect();
        let mut done = run_bounded(jobs, 4, Duration::from_secs(60)).await;
        done.sort_unstable();
        assert_eq!(done, (0..30).collect::<Vec<_>>());
        assert_eq!(peak.load(Ordering::SeqCst), 4);
    }

    #[tokio::test(start_paused = true)]
    async fn lookups_still_running_at_the_deadline_are_dropped() {
        let jobs: Vec<_> = [1_u64, 1, 100]
            .into_iter()
            .map(|secs| async move {
                tokio::time::sleep(Duration::from_secs(secs)).await;
                secs
            })
            .collect();
        let done = run_bounded(jobs, 3, Duration::from_secs(5)).await;
        assert_eq!(done, [1, 1]);
    }

    #[test]
    fn the_latest_event_for_an_allowance_wins_and_zero_removes_it() {
        let entries = fold(
            &[
                erc20(SPENDER, 5, 10),
                erc20(OTHER, 7, 11),
                erc20(SPENDER, 9, 12),
            ],
            0,
        );
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].spender, OTHER);
        assert_eq!(entries[1].amount, Some(U256::from(9)));
        assert_eq!(entries[1].block_number, 12);

        let revoked = fold(&[erc20(SPENDER, 5, 10), erc20(SPENDER, 0, 11)], 0);
        assert!(revoked.is_empty());
    }

    #[test]
    fn nft_approvals_are_per_token_and_per_operator() {
        let single = |approved: Address, id: u64, block| {
            log(
                TOKEN,
                vec![
                    approval_topic(),
                    topic(OWNER),
                    topic(approved),
                    U256::from(id).into(),
                ],
                Vec::new(),
                block,
                0,
            )
        };
        let all = |approved: bool, block| {
            log(
                TOKEN,
                vec![approval_for_all_topic(), topic(OWNER), topic(SPENDER)],
                U256::from(u8::from(approved)).to_be_bytes::<32>().to_vec(),
                block,
                1,
            )
        };
        let entries = fold(
            &[
                single(SPENDER, 1, 5),
                single(SPENDER, 2, 6),
                single(Address::ZERO, 1, 7),
                all(true, 8),
            ],
            0,
        );
        assert_eq!(entries.len(), 2);
        assert!(
            matches!(entries[0].key, Key::Erc721 { token_id, .. } if token_id == U256::from(2))
        );
        assert!(matches!(entries[1].key, Key::All { .. }));
        assert!(fold(&[all(true, 8), all(false, 9)], 0).is_empty());
    }

    #[test]
    fn permit2_allowances_expire() {
        let permit = |amount: u64, expiry: u64| {
            log(
                PERMIT2,
                vec![
                    permit2_approval_topic(),
                    topic(OWNER),
                    topic(TOKEN),
                    topic(SPENDER),
                ],
                [
                    U256::from(amount).to_be_bytes::<32>(),
                    U256::from(expiry).to_be_bytes::<32>(),
                ]
                .concat(),
                4,
                0,
            )
        };
        assert_eq!(fold(&[permit(100, 2_000)], 1_000).len(), 1);
        assert_eq!(fold(&[permit(100, 0)], 1_000).len(), 1);
        assert!(fold(&[permit(100, 999)], 1_000).is_empty());
        assert!(fold(&[permit(0, 2_000)], 1_000).is_empty());
    }

    #[test]
    fn malformed_logs_are_ignored() {
        let short = log(
            TOKEN,
            vec![approval_topic(), topic(OWNER), topic(SPENDER)],
            vec![1, 2],
            1,
            0,
        );
        let no_topics = log(TOKEN, Vec::new(), Vec::new(), 1, 0);
        let fake_permit2 = log(
            TOKEN,
            vec![
                permit2_approval_topic(),
                topic(OWNER),
                topic(TOKEN),
                topic(SPENDER),
            ],
            vec![0; 64],
            1,
            0,
        );
        assert!(fold(&[short, no_topics, fake_permit2], 0).is_empty());
    }

    #[test]
    fn event_signatures_match_the_known_hashes() {
        assert_eq!(
            format!("{:#x}", approval_topic()),
            "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925"
        );
        assert_eq!(
            format!("{:#x}", approval_for_all_topic()),
            "0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31"
        );
    }
}
