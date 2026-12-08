//! `POST /v1/approvals`: the allowances one owner has granted on one chain, computed from logs
//! and forgotten. The owner's address lives in memory for the length of the request.

use std::collections::BTreeMap;

use alloy_primitives::{Address, B256, Bytes as EvmBytes, U256, address, keccak256};
use axum::Extension;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::Response;
use serde::{Deserialize, Serialize};

use crate::chain::{Chain, ChainError, ChainLog, LogFilter};
use crate::error::ApiError;
use crate::request::{address as parse_address, decimal_u64, json_body, required, supported_chain};
use crate::respond::{self, Binding};
use crate::{AppState, RequestHash};

const LIFETIME_SECS: u64 = 300;
/// Requests one call may make for logs, counting every split of an over-large range.
const MAX_LOG_REQUESTS: u32 = 64;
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
    to_block: String,
}

#[derive(Serialize)]
struct ApprovalJson {
    token: String,
    spender: String,
    standard: &'static str,
    amount: Option<String>,
    token_id: Option<String>,
    block_number: String,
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

    let chain = state.services.chain.as_ref();
    let head = chain.head(chain_id).await.map_err(unavailable)?;
    let mut approvals = Vec::new();
    if from_block <= head {
        let mut logs = owner_logs(chain, chain_id, owner, from_block, head).await?;
        logs.sort_by_key(|log| (log.block_number, log.log_index));
        let entries = fold(&logs, state.now());
        approvals = describe(chain, chain_id, head, entries).await?;
    }
    let body = Body {
        approvals,
        to_block: head.to_string(),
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

fn unavailable(_: ChainError) -> ApiError {
    ApiError::Unavailable
}

fn topic(address: Address) -> B256 {
    address.into_word()
}

async fn owner_logs(
    chain: &dyn Chain,
    chain_id: u64,
    owner: Address,
    from_block: u64,
    to_block: u64,
) -> Result<Vec<ChainLog>, ApiError> {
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
    let mut budget = MAX_LOG_REQUESTS;
    let mut logs = collect(chain, chain_id, &token_events, &mut budget).await?;
    logs.extend(collect(chain, chain_id, &permit2_events, &mut budget).await?);
    if logs.len() > MAX_LOGS {
        return Err(ApiError::Unavailable);
    }
    Ok(logs)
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
