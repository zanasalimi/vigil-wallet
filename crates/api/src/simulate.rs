//! `POST /v1/simulate`: runs one unsigned transaction for one sender at the chain head and
//! signs what happened.
//!
//! The digest in the answer is computed here from the bytes that were executed, so a client
//! cannot be handed a verdict that names one transaction while describing another.

mod risk;

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use alloy_primitives::{Address, B256, Bytes as EvmBytes, U256, keccak256};
use alloy_sol_types::{Panic, Revert, SolError};
use axum::Extension;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::Response;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use vigil_core::decode::{MAX_INPUT_BYTES, ReasonCode, transaction_fields};
use vigil_core::digest::{SigningKind, signing_digest};
use vigil_risk::intent::Intent;
use vigil_risk::model::Asset;
use vigil_simulator::{
    AccessListItem, AccountState, Approval, BlockContext, Config, ProxyImplementation,
    RevertReason, Simulation, SimulationError, StateError, StateSource, Status, TokenStandard,
    Transaction,
};

use crate::chain::{PinnedState, block_time_secs, head_is_fresh};
use crate::error::{ApiError, Reason};
use crate::lookup::Read;
use crate::request::{address, decimal_u256, invalid, json_body, required, supported_chain};
use crate::respond::{self, Binding};
use crate::{AppState, RequestHash};

const LIFETIME_SECS: u64 = 60;
/// Longer than the node reads' own deadline, so a stuck read ends the simulation first.
const RUN_TIMEOUT: Duration = Duration::from_secs(4);
/// What the simulation should be done by, counted from the pin: the app gives it six seconds
/// and the response still has to be signed and sent.
const RESPONSE_BUDGET: Duration = Duration::from_millis(4_300);
/// The most the lookups of one simulation wait, and the least they are given when the
/// simulation itself took most of the budget.
const LOOKUP_BUDGET: Duration = Duration::from_millis(2_400);
const MIN_LOOKUP_BUDGET: Duration = Duration::from_millis(600);

/// Stops the task it holds when dropped, so a request that fails early leaves no lookups
/// running behind it.
struct Abort<T>(tokio::task::JoinHandle<T>);

impl<T> Drop for Abort<T> {
    fn drop(&mut self) {
        self.0.abort();
    }
}
const MAX_ITEMS: usize = 128;
const MAX_REVERT_BYTES: usize = 1_024;
/// Length of `MAX_INPUT_BYTES` bytes in unpadded base64url.
const MAX_ENCODED_TX: usize = MAX_INPUT_BYTES.div_ceil(3) * 4;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    chain_id: Option<String>,
    from: Option<String>,
    tx: Option<String>,
    intent: Option<IntentRequest>,
}

/// What the user set out to do, so the server can say when the simulation shows something
/// else. Only the kinds that a plain simulation can check on its own.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IntentRequest {
    kind: Option<String>,
    /// `send`: `native` or the token's address.
    asset: Option<String>,
    amount: Option<String>,
    /// `send`: the recipient.
    to: Option<String>,
    /// `approve`: the token and the spender.
    token: Option<String>,
    spender: Option<String>,
    /// `swap`: what is sold and bought, each `native` or a token address, and the least the
    /// user accepts of the bought asset.
    sell: Option<String>,
    sell_amount: Option<String>,
    buy: Option<String>,
    buy_min: Option<String>,
}

/// `native` or a token address.
fn asset(text: &str, field: &'static str) -> Result<Asset, ApiError> {
    match text {
        "native" => Ok(Asset::Native),
        token => Ok(Asset::Token(address(token, field)?)),
    }
}

impl IntentRequest {
    /// A field that does not belong to the kind is refused, so a request cannot say two things.
    fn only(&self, used: &[&str]) -> Result<(), ApiError> {
        let given = [
            ("asset", self.asset.is_some()),
            ("amount", self.amount.is_some()),
            ("to", self.to.is_some()),
            ("token", self.token.is_some()),
            ("spender", self.spender.is_some()),
            ("sell", self.sell.is_some()),
            ("sell_amount", self.sell_amount.is_some()),
            ("buy", self.buy.is_some()),
            ("buy_min", self.buy_min.is_some()),
        ];
        for (name, present) in given {
            if present && !used.contains(&name) {
                return Err(invalid("intent", Reason::InvalidValue));
            }
        }
        Ok(())
    }

    fn parse(&self) -> Result<Intent, ApiError> {
        match required(self.kind.as_deref(), "intent.kind")? {
            "send" => {
                self.only(&["asset", "amount", "to"])?;
                Ok(Intent::Send {
                    asset: asset(
                        required(self.asset.as_deref(), "intent.asset")?,
                        "intent.asset",
                    )?,
                    amount: decimal_u256(
                        required(self.amount.as_deref(), "intent.amount")?,
                        "intent.amount",
                    )?,
                    to: address(required(self.to.as_deref(), "intent.to")?, "intent.to")?,
                })
            }
            "approve" => {
                self.only(&["token", "spender", "amount"])?;
                Ok(Intent::Approve {
                    token: address(
                        required(self.token.as_deref(), "intent.token")?,
                        "intent.token",
                    )?,
                    spender: address(
                        required(self.spender.as_deref(), "intent.spender")?,
                        "intent.spender",
                    )?,
                    amount: decimal_u256(
                        required(self.amount.as_deref(), "intent.amount")?,
                        "intent.amount",
                    )?,
                })
            }
            "swap" => {
                self.only(&["sell", "sell_amount", "buy", "buy_min"])?;
                Ok(Intent::Swap {
                    asset_in: asset(
                        required(self.sell.as_deref(), "intent.sell")?,
                        "intent.sell",
                    )?,
                    amount_in: decimal_u256(
                        required(self.sell_amount.as_deref(), "intent.sell_amount")?,
                        "intent.sell_amount",
                    )?,
                    asset_out: asset(required(self.buy.as_deref(), "intent.buy")?, "intent.buy")?,
                    min_out: self
                        .buy_min
                        .as_deref()
                        .map(|min| decimal_u256(min, "intent.buy_min"))
                        .transpose()?,
                })
            }
            _ => Err(invalid("intent.kind", Reason::InvalidValue)),
        }
    }
}

#[derive(Serialize)]
struct Body {
    verdict: &'static str,
    digest: String,
    from: String,
    status: &'static str,
    revert_data: Option<String>,
    gas_used: String,
    base_fee_per_gas: String,
    block_gas_limit: String,
    deltas: Vec<Delta>,
    approvals: Vec<ApprovalJson>,
    /// Wire names of the risk engine's and the intent check's findings, most severe first.
    risk_reasons: Vec<&'static str>,
    /// The EIP-1967 implementation slot of each proxy the transaction loaded, so the app can read
    /// the same slots again before it submits and notice an upgrade in between.
    implementations: Vec<ImplementationJson>,
}

#[derive(Serialize)]
struct ImplementationJson {
    /// `proxy` for an EIP-1967 proxy, `delegation` for an account that runs another contract's
    /// code, so the app knows which of the two to read again.
    kind: &'static str,
    proxy: String,
    implementation: String,
}

#[derive(Serialize, PartialEq, Eq)]
struct Delta {
    standard: &'static str,
    token: Option<String>,
    token_id: Option<String>,
    amount: String,
}

#[derive(Serialize, PartialEq, Eq)]
struct ApprovalJson {
    standard: &'static str,
    token: String,
    spender: String,
    token_id: Option<String>,
    amount: Option<String>,
    granted: bool,
}

pub(crate) async fn simulate(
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
    let from = address(required(parsed.from.as_deref(), "from")?, "from")?;
    let raw = decode_tx(required(parsed.tx.as_deref(), "tx")?)?;
    let tx = transaction_fields(&raw).map_err(|refusal| {
        let reason = if refusal.reasons.contains(&ReasonCode::InputTooLarge) {
            Reason::TooLong
        } else {
            Reason::InvalidFormat
        };
        invalid("tx", reason)
    })?;
    // The signed bytes name their chain; a mismatch with the request would simulate a
    // transaction no wallet could send.
    if tx.chain_id != chain_id || tx.has_authorizations {
        return Err(invalid("tx", Reason::InvalidValue));
    }
    let intent = parsed
        .intent
        .as_ref()
        .map(IntentRequest::parse)
        .transpose()?;
    let digest = signing_digest(SigningKind::Transaction, chain_id, &raw);

    let transaction = Transaction {
        from,
        to: tx.to,
        value: tx.value,
        data: EvmBytes::from(tx.data),
        gas_limit: tx.gas_limit,
        chain_id,
        max_fee_per_gas: tx.max_fee_per_gas.saturating_to(),
        max_priority_fee_per_gas: tx.max_priority_fee_per_gas.map(|fee| fee.saturating_to()),
        access_list: tx
            .access_list
            .into_iter()
            .map(|(address, storage_keys)| AccessListItem {
                address,
                storage_keys,
            })
            .collect(),
    };
    let started = Instant::now();
    let pinned = state
        .services
        .chain
        .pin_for(chain_id, &transaction)
        .await
        .map_err(|_| ApiError::Unavailable)?;
    let block = pinned.block();
    // A node that has fallen behind must not get its old state signed as the present.
    if !head_is_fresh(chain_id, block.timestamp, state.now()) {
        return Err(ApiError::Unavailable);
    }
    let data = transaction.data.clone();
    let (to, now) = (
        transaction.to,
        block.timestamp.saturating_add(block_time_secs(chain_id)),
    );
    // The account called is judged whatever the run shows, so its lookup runs during the
    // simulation instead of after it.
    let early = to.map(|to| {
        let state = state.clone();
        Abort(tokio::spawn(async move {
            risk::read_all(&state, chain_id, block.number, vec![to], LOOKUP_BUDGET).await
        }))
    });
    let mut run = execute(pinned, transaction, digest).await?;
    let mut reads = match early {
        Some(mut early) => (&mut early.0).await.unwrap_or_default(),
        None => BTreeMap::new(),
    };
    let later: Vec<Address> = run
        .candidates
        .addresses()
        .into_iter()
        .filter(|address| !reads.contains_key(address))
        .collect();
    let left = RESPONSE_BUDGET.saturating_sub(started.elapsed());
    reads.extend(
        risk::read_all(
            &state,
            chain_id,
            block.number,
            later,
            left.clamp(MIN_LOOKUP_BUDGET, LOOKUP_BUDGET),
        )
        .await,
    );
    run.body.risk_reasons = risk::reasons(
        &risk::Call {
            chain_id,
            now,
            to,
            data: &data,
            intent: intent.as_ref(),
        },
        &run.body,
        &run.candidates,
        &reads,
        run.env_differs,
    );
    run.body.implementations.extend(delegations(
        &reads,
        MAX_ITEMS.saturating_sub(run.body.implementations.len()),
    ));
    let body = run.body;
    respond::signed(
        &state,
        request,
        Binding {
            chain_id,
            block_number: block.number,
            lifetime_secs: LIFETIME_SECS,
        },
        &body,
    )
}

fn decode_tx(text: &str) -> Result<Vec<u8>, ApiError> {
    if text.is_empty() {
        return Err(invalid("tx", Reason::TooShort));
    }
    if text.len() > MAX_ENCODED_TX {
        return Err(invalid("tx", Reason::TooLong));
    }
    URL_SAFE_NO_PAD
        .decode(text)
        .map_err(|_| invalid("tx", Reason::InvalidFormat))
}

struct Run {
    body: Body,
    candidates: risk::Candidates,
    /// The same transaction did something else in a later block.
    env_differs: bool,
}

/// The state of the head with the block moved forward, so contracts that read the block
/// number or time see what they would when the transaction is included.
///
/// Every run after the first also gets its own randomness, block producer and recent block
/// hashes, derived from the head's and the run's index. Which of them the real block will carry
/// is not known, so a contract keyed on one has to look different in at least one run.
struct AtBlock<'a> {
    inner: &'a dyn StateSource,
    block: BlockContext,
    run: u64,
    /// The made-up producer of a re-run. It is not an account on the chain, and asking the node
    /// about it would only cost a round trip, or fail on a recorded state.
    producer: Option<Address>,
}

impl<'a> AtBlock<'a> {
    fn new(inner: &'a dyn StateSource, blocks_ahead: u64, block_time: u64, run: u64) -> Self {
        let mut block = inner.block();
        block.number = block.number.saturating_add(blocks_ahead);
        block.timestamp = block
            .timestamp
            .saturating_add(blocks_ahead.saturating_mul(block_time));
        let mut producer = None;
        if run > 0 {
            block.prevrandao = vary(block.prevrandao, run);
            let varied = Address::from_word(vary(
                B256::left_padding_from(block.coinbase.as_slice()),
                run,
            ));
            block.coinbase = varied;
            producer = Some(varied);
        }
        Self {
            inner,
            block,
            run,
            producer,
        }
    }
}

/// A word that depends on `word` and `run` and whose lowest bit alternates with the run, so
/// that a contract keying on its parity sees both values whatever the head's was.
fn vary(word: B256, run: u64) -> B256 {
    let mut input = word.to_vec();
    input.extend_from_slice(&run.to_be_bytes());
    let mut varied = keccak256(input).0;
    let parity = word.0.last().map_or(0, |byte| byte & 1) ^ u8::from(run % 2 == 1);
    if let Some(last) = varied.last_mut() {
        *last = (*last & !1) | parity;
    }
    B256::new(varied)
}

impl StateSource for AtBlock<'_> {
    fn chain_id(&self) -> u64 {
        self.inner.chain_id()
    }
    fn block(&self) -> BlockContext {
        self.block.clone()
    }
    fn account(&self, address: Address) -> Result<Option<AccountState>, StateError> {
        if self.producer == Some(address) {
            return Ok(None);
        }
        self.inner.account(address)
    }
    fn storage(&self, address: Address, slot: U256) -> Result<U256, StateError> {
        if self.producer == Some(address) {
            return Ok(U256::ZERO);
        }
        self.inner.storage(address, slot)
    }
    fn block_hash(&self, number: u64) -> Result<B256, StateError> {
        let hash = self.inner.block_hash(number)?;
        Ok(if self.run > 0 {
            vary(hash, self.run)
        } else {
            hash
        })
    }
}

/// How far past the first run the others are placed. Neighbouring blocks differ under any
/// modulus, and the long steps reach a contract that keys on a window of a few hundred
/// blocks. The first four are small and distinct so that no one modulus can hide all of them.
const LATER_BLOCKS: [u64; 7] = [1, 2, 4, 7, 12, 49, 300];
/// What the extra runs may spend together; past it the match is not shown.
const LATER_BUDGET: Duration = Duration::from_millis(1_500);

/// Simulates on a blocking thread, because the simulator is synchronous and its state reads
/// block. The timeout ends the wait, and the reads' own deadline ends the thread.
///
/// The first run is the block after the head, which is where the transaction would land. The
/// others are later blocks: a contract that pays out only after some block or time, or that
/// keys on the gas or the origin, shows a different result in one of them.
async fn execute(
    state: PinnedState,
    transaction: Transaction,
    digest: [u8; 32],
) -> Result<Run, ApiError> {
    let task = tokio::task::spawn_blocking(move || {
        let head = state.block();
        let step = block_time_secs(transaction.chain_id);
        let next = AtBlock::new(&*state, 1, step, 0);
        let outcome = vigil_simulator::simulate(&next, &transaction, &Config::default());
        match outcome {
            // The node could not answer, which says nothing about the transaction.
            Err(SimulationError::State(_) | SimulationError::MalformedState) => {
                return Err(ApiError::Unavailable);
            }
            Err(SimulationError::ChainMismatch) => return Err(ApiError::Internal),
            _ => {}
        }
        let (env_reads, proxies) = outcome
            .as_ref()
            .map(|sim| (sim.env_reads.clone(), sim.proxies.clone()))
            .unwrap_or_default();
        let mut body = build_body(digest, transaction.from, &head, outcome);
        body.implementations = implementations(&proxies);
        let env_differs = matches!(body.status, "success" | "reverted")
            && differs_later(&*state, &transaction, step, &body, digest);
        let candidates = risk::candidates(&next, transaction.to, &body, &env_reads);
        Ok(Run {
            body,
            candidates,
            env_differs,
        })
    });
    tokio::time::timeout(RUN_TIMEOUT, task)
        .await
        .map_err(|_| ApiError::Unavailable)?
        .map_err(|_| ApiError::Unavailable)?
}

/// Whether the transaction, run again at each of `LATER_BLOCKS`, changes what it moves. A run
/// that cannot finish counts as different: what cannot be shown to match is not shown safe.
fn differs_later(
    state: &(dyn StateSource + Send + Sync),
    transaction: &Transaction,
    step: u64,
    first: &Body,
    digest: [u8; 32],
) -> bool {
    let started = Instant::now();
    LATER_BLOCKS.iter().zip(1_u64..).any(|(ahead, run)| {
        if started.elapsed() > LATER_BUDGET {
            return true;
        }
        let later = AtBlock::new(state, 1_u64.saturating_add(*ahead), step, run);
        let outcome = vigil_simulator::simulate(&later, transaction, &Config::default());
        if outcome.is_err() {
            return true;
        }
        let second = build_body(digest, transaction.from, &state.block(), outcome);
        differs(first, &second)
    })
}

/// Whether a later run does something with value that the first did not. A later run that
/// reverts moves nothing, which is what a deadline or a price limit does once its time has
/// passed, so it is no difference. One that errors is not shown to match.
fn differs(first: &Body, later: &Body) -> bool {
    match later.status {
        "success" if first.status == "success" => {
            later.deltas != first.deltas || later.approvals != first.approvals
        }
        "success" => !later.deltas.is_empty() || !later.approvals.is_empty(),
        "reverted" => false,
        _ => true,
    }
}

/// The EIP-1967 implementation of every proxy the transaction loaded, for the app to compare
/// with the chain right before it submits. A slot word that is not an address is left out.
fn implementations(proxies: &[ProxyImplementation]) -> Vec<ImplementationJson> {
    proxies
        .iter()
        .filter_map(|proxy| {
            let (padding, tail) = proxy.implementation.0.split_at(12);
            padding
                .iter()
                .all(|byte| *byte == 0)
                .then(|| ImplementationJson {
                    kind: "proxy",
                    proxy: proxy.proxy.to_checksum(None),
                    implementation: Address::from_slice(tail).to_checksum(None),
                })
        })
        .take(MAX_ITEMS)
        .collect()
}

/// The contract each delegated account runs, for the app to read again right before it submits:
/// a delegation can be pointed elsewhere at any time.
fn delegations(reads: &BTreeMap<Address, Read>, room: usize) -> Vec<ImplementationJson> {
    reads
        .iter()
        .filter_map(|(account, read)| {
            read.delegation.map(|delegate| ImplementationJson {
                kind: "delegation",
                proxy: account.to_checksum(None),
                implementation: delegate.to_checksum(None),
            })
        })
        .take(room)
        .collect()
}

fn build_body(
    digest: [u8; 32],
    from: Address,
    block: &BlockContext,
    outcome: Result<Simulation, SimulationError>,
) -> Body {
    let mut body = Body {
        verdict: "simulation",
        digest: digest.iter().map(|byte| format!("{byte:02x}")).collect(),
        from: from.to_checksum(None),
        status: "error",
        revert_data: None,
        gas_used: "0".to_owned(),
        base_fee_per_gas: block.basefee.to_string(),
        block_gas_limit: block.gas_limit.to_string(),
        deltas: Vec::new(),
        approvals: Vec::new(),
        risk_reasons: Vec::new(),
        implementations: Vec::new(),
    };
    // Anything rejected before execution keeps the `error` defaults.
    let Ok(simulation) = outcome else {
        return body;
    };
    body.gas_used = simulation.gas_used.to_string();
    match &simulation.status {
        Status::Success => {
            let Some(deltas) = deltas(&simulation, from) else {
                return body;
            };
            let approvals = approvals(&simulation, from);
            if deltas.len() > MAX_ITEMS || approvals.len() > MAX_ITEMS {
                return body;
            }
            body.status = "success";
            body.deltas = deltas;
            body.approvals = approvals;
        }
        Status::Reverted(reason) => {
            body.status = "reverted";
            body.revert_data = Some(hex(&revert_bytes(reason)));
            body.deltas = native_only(&simulation, from).unwrap_or_default();
        }
        Status::Halted(halt) => match halt {
            vigil_simulator::Halt::OutOfGas | vigil_simulator::Halt::Other => {
                body.status = "reverted";
            }
            // The simulator's own budgets ran out, so nothing was learned about the
            // transaction.
            vigil_simulator::Halt::MemoryLimit | vigil_simulator::Halt::StepBudget => {
                body.gas_used = "0".to_owned();
            }
        },
    }
    body
}

fn revert_bytes(reason: &RevertReason) -> Vec<u8> {
    let mut bytes = match reason {
        RevertReason::Empty => Vec::new(),
        RevertReason::Error(text) => Revert::from(text.as_str()).abi_encode(),
        RevertReason::Panic(code) => Panic { code: *code }.abi_encode(),
        RevertReason::Custom(data) => data.to_vec(),
    };
    bytes.truncate(MAX_REVERT_BYTES);
    bytes
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// A signed decimal for a change of `after - before`, or `None` when nothing changed.
fn signed_amount(before: U256, after: U256) -> Option<String> {
    match after.cmp(&before) {
        std::cmp::Ordering::Equal => None,
        std::cmp::Ordering::Greater => Some((after - before).to_string()),
        std::cmp::Ordering::Less => Some(format!("-{}", before - after)),
    }
}

/// The sender's native balance change without the fee, which the contract leaves out.
fn native_delta(simulation: &Simulation, from: Address) -> Option<Option<Delta>> {
    let Some(change) = simulation.native_changes.iter().find(|c| c.account == from) else {
        return Some(None);
    };
    // The fee is already deducted from `after`; adding it back isolates the transfer.
    let after = change.after.checked_add(simulation.fee)?;
    Some(signed_amount(change.before, after).map(|amount| Delta {
        standard: "native",
        token: None,
        token_id: None,
        amount,
    }))
}

fn native_only(simulation: &Simulation, from: Address) -> Option<Vec<Delta>> {
    Some(native_delta(simulation, from)?.into_iter().collect())
}

fn deltas(simulation: &Simulation, from: Address) -> Option<Vec<Delta>> {
    let mut out = native_only(simulation, from)?;
    for flow in simulation
        .token_flows
        .iter()
        .filter(|flow| flow.holder == from)
    {
        let Some(amount) = signed_amount(flow.sent, flow.received) else {
            continue;
        };
        let (standard, token_id) = match flow.standard {
            TokenStandard::Erc20 => ("erc20", None),
            TokenStandard::Erc721 => ("erc721", flow.id),
            TokenStandard::Erc1155 => ("erc1155", flow.id),
        };
        out.push(Delta {
            standard,
            token: Some(flow.token.to_checksum(None)),
            token_id: token_id.map(|id| id.to_string()),
            amount,
        });
    }
    Some(out)
}

fn approvals(simulation: &Simulation, from: Address) -> Vec<ApprovalJson> {
    // `ApprovalForAll` is shared by ERC-721 and ERC-1155; a token seen moving ERC-1155 balances
    // in this transaction is the latter, anything else is reported as the former.
    let erc1155: BTreeMap<Address, ()> = simulation
        .token_flows
        .iter()
        .filter(|flow| flow.standard == TokenStandard::Erc1155)
        .map(|flow| (flow.token, ()))
        .collect();
    simulation
        .approvals
        .iter()
        .filter_map(|approval| match approval {
            Approval::Erc20 {
                token,
                owner,
                spender,
                amount,
            } if *owner == from => Some(ApprovalJson {
                standard: "erc20",
                token: token.to_checksum(None),
                spender: spender.to_checksum(None),
                token_id: None,
                amount: Some(amount.to_string()),
                granted: *amount != U256::ZERO,
            }),
            Approval::Permit2 {
                token,
                owner,
                spender,
                amount,
            } if *owner == from => Some(ApprovalJson {
                standard: "permit2",
                token: token.to_checksum(None),
                spender: spender.to_checksum(None),
                token_id: None,
                amount: Some(amount.to_string()),
                granted: *amount != U256::ZERO,
            }),
            Approval::Erc721 {
                token,
                owner,
                approved,
                token_id,
            } if *owner == from => Some(ApprovalJson {
                standard: "erc721",
                token: token.to_checksum(None),
                spender: approved.to_checksum(None),
                token_id: Some(token_id.to_string()),
                amount: None,
                granted: *approved != Address::ZERO,
            }),
            Approval::ForAll {
                token,
                owner,
                operator,
                approved,
            } if *owner == from => Some(ApprovalJson {
                standard: if erc1155.contains_key(token) {
                    "erc1155_all"
                } else {
                    "erc721_all"
                },
                token: token.to_checksum(None),
                spender: operator.to_checksum(None),
                token_id: None,
                amount: None,
                granted: *approved,
            }),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permit2_approvals_are_the_senders_own_and_granted_by_amount() {
        let (me, other, token, spender) = (
            Address::repeat_byte(1),
            Address::repeat_byte(2),
            Address::repeat_byte(3),
            Address::repeat_byte(4),
        );
        let permit2 = |owner, amount: u64| Approval::Permit2 {
            token,
            owner,
            spender,
            amount: U256::from(amount),
        };
        let simulation = Simulation {
            block_number: 1,
            status: vigil_simulator::Status::Success,
            gas_used: 0,
            fee: U256::ZERO,
            native_changes: vec![],
            token_flows: vec![],
            sender_balances: vec![],
            approvals: vec![permit2(me, 0), permit2(other, 9), permit2(me, 7)],
            env_reads: vec![],
            proxies: vec![],
        };
        let found: Vec<_> = approvals(&simulation, me)
            .into_iter()
            .map(|a| (a.standard, a.amount, a.granted))
            .collect();
        assert_eq!(
            found,
            [
                ("permit2", Some("0".to_owned()), false),
                ("permit2", Some("7".to_owned()), true),
            ]
        );
    }

    #[test]
    fn signed_amounts_have_one_sign_and_no_zero() {
        assert_eq!(signed_amount(U256::from(5), U256::from(5)), None);
        assert_eq!(
            signed_amount(U256::from(5), U256::from(8)).as_deref(),
            Some("3")
        );
        assert_eq!(
            signed_amount(U256::from(8), U256::from(5)).as_deref(),
            Some("-3")
        );
        assert_eq!(
            signed_amount(U256::ZERO, U256::MAX).as_deref(),
            Some(U256::MAX.to_string().as_str())
        );
        assert_eq!(
            signed_amount(U256::MAX, U256::ZERO).unwrap(),
            format!("-{}", U256::MAX)
        );
    }

    #[test]
    fn encoded_transactions_are_canonical_and_bounded() {
        assert!(decode_tx("AvhvgwCqNg").is_ok());
        for bad in ["", "AvhvgwCqNg==", "Avh+gwCqNg", "Avhv gwCq", "AvhvgwCqNh"] {
            assert!(decode_tx(bad).is_err(), "{bad}");
        }
        assert_eq!(
            decode_tx(&"A".repeat(MAX_ENCODED_TX + 1)),
            Err(invalid("tx", Reason::TooLong))
        );
    }

    #[test]
    fn revert_data_is_re_encoded_and_capped() {
        assert!(revert_bytes(&RevertReason::Empty).is_empty());
        let encoded = revert_bytes(&RevertReason::Error("no".to_owned()));
        assert_eq!(encoded[..4], [0x08, 0xc3, 0x79, 0xa0]);
        assert_eq!(
            revert_bytes(&RevertReason::Panic(U256::from(0x11)))[..4],
            [0x4e, 0x48, 0x7b, 0x71]
        );
        let long = revert_bytes(&RevertReason::Custom(vec![7; 5_000].into()));
        assert_eq!(long.len(), MAX_REVERT_BYTES);
    }

    fn body(status: &'static str, deltas: Vec<Delta>) -> Body {
        Body {
            verdict: "simulation",
            digest: String::new(),
            from: String::new(),
            status,
            revert_data: None,
            gas_used: "0".to_owned(),
            base_fee_per_gas: "0".to_owned(),
            block_gas_limit: "0".to_owned(),
            deltas,
            approvals: Vec::new(),
            risk_reasons: Vec::new(),
            implementations: Vec::new(),
        }
    }

    fn native(amount: &str) -> Delta {
        Delta {
            standard: "native",
            token: None,
            token_id: None,
            amount: amount.to_owned(),
        }
    }

    #[test]
    fn a_later_run_that_reverts_is_not_a_difference() {
        let first = body("success", vec![native("-1")]);
        assert!(!differs(&first, &body("reverted", Vec::new())));
    }

    #[test]
    fn a_later_run_that_cannot_finish_is_a_difference() {
        let first = body("success", Vec::new());
        assert!(differs(&first, &body("error", Vec::new())));
    }

    #[test]
    fn a_later_success_with_other_effects_is_a_difference() {
        let first = body("success", Vec::new());
        assert!(differs(&first, &body("success", vec![native("-5")])));
        assert!(!differs(&first, &body("success", Vec::new())));
    }

    #[test]
    fn after_a_revert_only_a_later_success_with_effects_counts() {
        let first = body("reverted", Vec::new());
        assert!(differs(&first, &body("success", vec![native("-5")])));
        assert!(!differs(&first, &body("success", Vec::new())));
        assert!(!differs(&first, &body("reverted", Vec::new())));
    }
}
