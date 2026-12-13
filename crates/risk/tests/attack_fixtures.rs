#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test harness: a malformed fixture or a failed expectation must stop the run"
)]

//! Runs every file in `fixtures/attacks/cases` through the decoders, the risk rules and the
//! signing policy and compares the outcome with what the fixture says.
//!
//! `expected` in a fixture is the outcome of the request on its own merits. The reasons the
//! policy adds for every request of a kind are removed before comparing, and the full outcome
//! is checked separately: it is never weaker than the fixture, and an attack is never
//! signable.

use std::collections::BTreeSet;
use std::path::PathBuf;

use alloy_primitives::{Address, U256, hex};
use alloy_rlp::{Encodable, Header};
use serde_json::{Value, json};
use vigil_core::decode::{
    self, Call, DecodeContext, Nested, decode_authorization, decode_calldata, transaction_fields,
};
use vigil_core::policy::{
    AssetInfo, Inputs, PolicyOutcome, ReasonCode, Requester, RiskRole, RiskVerdict, SignContext,
    SignRequest, Signer, evaluate,
};
use vigil_core::reason::Level;
use vigil_risk::facts::{AccountKind, ContractFacts, Facts, Verification};
use vigil_risk::model::{Action, Grant, GrantKind, RiskInput, Simulation};
use vigil_risk::rules::assess;

/// Reasons the policy adds for a kind of request whatever its content.
///
/// `spender_unknown` is one of them: a decoded spender nobody answered for is unknown, and a
/// typed-data grant to one is red. The harness answers for every spender of a fixture that
/// carries chain facts; the case without an answer is asserted separately.
const POLICY_REASONS: [&str; 8] = [
    "contract_call",
    "personal_message",
    "spender_unknown",
    // Nothing in a fixture is a signed answer about the contract that receives a signature.
    "risk_incomplete",
    "verdict_unavailable",
    "simulation_failed",
    "simulation_reverted",
    "delta_mismatch",
];

/// Kinds that are decided in the app, by code that is not in these crates.
const APP_KINDS: [&str; 4] = ["address_pair", "deep_link", "qr_payload", "token_metadata"];

/// WalletConnect methods that carry something to sign.
const SIGNING_METHODS: [&str; 6] = [
    "eth_sendTransaction",
    "personal_sign",
    "eth_sign",
    "eth_signTypedData",
    "eth_signTypedData_v3",
    "eth_signTypedData_v4",
];

/// The intent check needs a simulation to compare against, and a fixture has none: its
/// `intent` only says the user meant a swap. The reason is raised by the intent verdict.
const NEEDS_SIMULATION: [&str; 1] = ["s7-swap-hidden-recipient"];

/// The app drops a WalletConnect request past its own deadline before it reaches the signer,
/// so the policy never sees it and has no code for it.
const DROPPED_BY_APP: [&str; 1] = ["d5-expired-session-request"];

const DEFAULT_NOW: u64 = 1_796_688_000;
/// Fixture state records whether an account has code and verified source, not how old it is.
/// An established contract keeps age out of the comparison.
const ESTABLISHED_AGE: u64 = 400 * 24 * 60 * 60;

fn cases() -> Vec<(String, Value)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/attacks/cases");
    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|p| {
            let text = std::fs::read_to_string(&p).unwrap();
            (
                p.file_stem().unwrap().to_string_lossy().into_owned(),
                serde_json::from_str(&text).unwrap(),
            )
        })
        .collect()
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap()
}

fn address(s: &str) -> Address {
    s.parse().unwrap()
}

fn number(s: &str) -> U256 {
    s.strip_prefix("0x").map_or_else(
        || U256::from_str_radix(s, 10).unwrap(),
        |h| U256::from_str_radix(h, 16).unwrap(),
    )
}

fn bytes(s: &str) -> Vec<u8> {
    hex::decode(s).unwrap()
}

/// What the fixture asks the wallet to sign.
enum Ask {
    Transaction(Vec<u8>),
    Personal(Vec<u8>),
    Typed(Vec<u8>),
    EthSign,
    Authorization(Vec<u8>),
}

/// An RLP integer: big-endian without leading zeros.
fn put_uint(value: U256, out: &mut Vec<u8>) {
    value.to_be_bytes_trimmed_vec().as_slice().encode(out);
}

/// Unsigned EIP-1559 encoding of a dapp's `eth_sendTransaction` object. The nonce is not
/// part of the request, and the policy does not judge it.
fn encode_transaction(request_chain: u64, tx: &Value) -> Vec<u8> {
    let chain = tx
        .get("chainId")
        .map_or(U256::from(request_chain), |c| number(c.as_str().unwrap()));
    let field = |key: &str| {
        tx.get(key)
            .map_or(U256::ZERO, |v| number(v.as_str().unwrap()))
    };
    let mut payload = Vec::new();
    put_uint(chain, &mut payload);
    0u64.encode(&mut payload);
    put_uint(field("maxPriorityFeePerGas"), &mut payload);
    put_uint(field("maxFeePerGas"), &mut payload);
    put_uint(field("gas"), &mut payload);
    match tx.get("to") {
        Some(to) => address(to.as_str().unwrap()).encode(&mut payload),
        None => payload.push(0x80),
    }
    put_uint(field("value"), &mut payload);
    let data = tx
        .get("data")
        .map_or(Vec::new(), |d| bytes(d.as_str().unwrap()));
    data.as_slice().encode(&mut payload);
    payload.push(0xc0);
    let mut out = vec![0x02];
    Header {
        list: true,
        payload_length: payload.len(),
    }
    .encode(&mut out);
    out.extend(payload);
    out
}

fn encode_authorization(auth: &Value) -> Vec<u8> {
    let mut payload = Vec::new();
    put_uint(number(text(auth, "chainId")), &mut payload);
    address(text(auth, "address")).encode(&mut payload);
    number(text(auth, "nonce")).to::<u64>().encode(&mut payload);
    let mut out = Vec::new();
    Header {
        list: true,
        payload_length: payload.len(),
    }
    .encode(&mut out);
    out.extend(payload);
    out
}

fn safe_tx_json(chain_id: u64, tx: &Value) -> Vec<u8> {
    let field = |key: &str| tx[key].as_str().unwrap().to_owned();
    json!({
        "types": {
            "EIP712Domain": [
                {"name": "chainId", "type": "uint256"},
                {"name": "verifyingContract", "type": "address"}
            ],
            "SafeTx": [
                {"name": "to", "type": "address"},
                {"name": "value", "type": "uint256"},
                {"name": "data", "type": "bytes"},
                {"name": "operation", "type": "uint8"},
                {"name": "safeTxGas", "type": "uint256"},
                {"name": "baseGas", "type": "uint256"},
                {"name": "gasPrice", "type": "uint256"},
                {"name": "gasToken", "type": "address"},
                {"name": "refundReceiver", "type": "address"},
                {"name": "nonce", "type": "uint256"}
            ]
        },
        "primaryType": "SafeTx",
        "domain": {"chainId": chain_id, "verifyingContract": field("safe")},
        "message": {
            "to": field("to"),
            "value": field("value"),
            "data": field("data"),
            "operation": tx["operation"].to_string(),
            "safeTxGas": field("safeTxGas"),
            "baseGas": field("baseGas"),
            "gasPrice": field("gasPrice"),
            "gasToken": field("gasToken"),
            "refundReceiver": field("refundReceiver"),
            "nonce": field("nonce"),
        }
    })
    .to_string()
    .into_bytes()
}

/// The JSON-RPC request inside the fixture, and who sent it.
fn rpc_request(case: &Value) -> (&Value, Option<String>) {
    let input = &case["input"];
    match text(case, "kind") {
        "walletconnect_request" => {
            let origin = input["params"]["verifyContext"]["verified"]["origin"]
                .as_str()
                .map(|o| o.trim_start_matches("https://").to_owned());
            (&input["params"]["request"], origin)
        }
        _ => (input, None),
    }
}

fn ask(case: &Value, chain_id: u64) -> Option<Ask> {
    if text(case, "kind") == "authorization_7702" {
        return Some(Ask::Authorization(encode_authorization(
            &case["input"]["authorization"],
        )));
    }
    if text(case, "kind") == "safe_tx" {
        return Some(Ask::Typed(safe_tx_json(chain_id, &case["input"])));
    }
    let (request, _) = rpc_request(case);
    if text(case, "kind") == "transaction" && request.get("encoded").is_some() {
        return Some(Ask::Transaction(bytes(text(request, "encoded"))));
    }
    let params = request.get("params")?;
    Some(match request.get("method")?.as_str()? {
        "eth_sendTransaction" => Ask::Transaction(encode_transaction(chain_id, &params[0])),
        "personal_sign" => Ask::Personal(bytes(params[0].as_str()?)),
        "eth_sign" => Ask::EthSign,
        "eth_signTypedData" | "eth_signTypedData_v3" | "eth_signTypedData_v4" => {
            Ask::Typed(params[1].as_str()?.as_bytes().to_vec())
        }
        _ => return None,
    })
}

fn facts(case: &Value) -> Facts {
    let mut facts = Facts::default();
    if let Some(accounts) = case["state"]["accounts"].as_object() {
        for (addr, account) in accounts {
            let mut f = ContractFacts::unknown();
            if account["kind"] == "eoa" {
                f.kind = AccountKind::Eoa;
            } else {
                f.kind = AccountKind::Contract;
                f.age_secs = Some(ESTABLISHED_AGE);
                f.verification = if account["verified"] == true {
                    Verification::Verified
                } else {
                    Verification::Unverified
                };
            }
            facts.insert(address(addr), f);
        }
    }
    facts
}

fn grant(token: Address, spender: Address, amount: U256, kind: GrantKind) -> Action {
    Action::Grant(Grant {
        token,
        spender,
        amount,
        kind,
    })
}

/// What risk needs to know about a call, read from the decoded calldata.
fn call_actions(target: Address, call: &Call, out: &mut Vec<Action>) {
    match call {
        Call::Approve { spender, value } => {
            out.push(grant(target, *spender, *value, GrantKind::Allowance));
        }
        Call::IncreaseAllowance { spender, added } => {
            out.push(grant(target, *spender, *added, GrantKind::Allowance));
        }
        Call::SetApprovalForAll { operator, approved } if *approved => {
            out.push(grant(
                target,
                *operator,
                U256::MAX,
                GrantKind::OperatorForAll,
            ));
        }
        Call::Permit2Approve {
            token,
            spender,
            amount,
            expiration,
        } => out.push(grant(
            *token,
            *spender,
            *amount,
            GrantKind::Permit2 {
                expiry: *expiration,
            },
        )),
        Call::Multicall { calls } => {
            for Nested {
                target: inner,
                call,
                ..
            } in calls
            {
                call_actions(inner.unwrap_or(target), call, out);
            }
        }
        _ => {}
    }
}

fn typed_actions(json_text: &str, now: u64, out: &mut Vec<Action>) {
    let doc: Value = serde_json::from_str(json_text).unwrap();
    let message = &doc["message"];
    let verifying = doc["domain"]["verifyingContract"]
        .as_str()
        .map(address)
        .unwrap_or_default();
    let expiry = |v: &Value| number(v.as_str().unwrap_or("0")).saturating_to::<u64>();
    match text(&doc, "primaryType") {
        "Permit" => out.push(grant(
            verifying,
            address(text(message, "spender")),
            number(text(message, "value")),
            GrantKind::Permit {
                expiry: expiry(&message["deadline"]),
            },
        )),
        "PermitSingle" => out.push(grant(
            address(text(&message["details"], "token")),
            address(text(message, "spender")),
            number(text(&message["details"], "amount")),
            GrantKind::Permit2 {
                expiry: expiry(&message["details"]["expiration"]),
            },
        )),
        "PermitBatch" => {
            for d in message["details"].as_array().unwrap() {
                out.push(grant(
                    address(text(d, "token")),
                    address(text(message, "spender")),
                    number(text(d, "amount")),
                    GrantKind::Permit2 {
                        expiry: expiry(&d["expiration"]),
                    },
                ));
            }
        }
        "PermitWitnessTransferFrom" => out.push(grant(
            address(text(&message["permitted"], "token")),
            address(text(message, "spender")),
            number(text(&message["permitted"], "amount")),
            GrantKind::Permit2 {
                expiry: expiry(&message["deadline"]),
            },
        )),
        _ => {}
    }
    let _ = now;
}

/// Risk reasons for the request, as the app would collect them from verified verdicts.
fn risk_reasons(case: &Value, chain_id: u64, ask: &Ask, now: u64) -> Vec<ReasonCode> {
    // A fixture without chain facts is about what the bytes say; risk with no facts at all
    // would only add that every address is unknown.
    if case["state"].get("accounts").is_none() {
        return Vec::new();
    }
    let mut actions = Vec::new();
    match ask {
        Ask::Transaction(raw) => {
            if let Ok(tx) = transaction_fields(raw)
                && let Some(to) = tx.to
            {
                if !tx.data.is_empty() {
                    actions.push(Action::Call { target: to });
                }
                call_actions(to, &decode_calldata(&tx.data), &mut actions);
            }
        }
        Ask::Typed(json_bytes) => {
            typed_actions(std::str::from_utf8(json_bytes).unwrap(), now, &mut actions);
        }
        Ask::Personal(_) | Ask::EthSign | Ask::Authorization(_) => {}
    }
    let verdict = assess(&RiskInput {
        chain_id,
        now,
        actions,
        simulation: Simulation::Unavailable,
        origin: None,
        facts: facts(case),
    });
    verdict
        .reasons
        .iter()
        .map(|r| ReasonCode::from_wire(r.code.as_str()).unwrap())
        .collect()
}

/// A fixture says which token a permit is for in prose only, so the token it is addressed to
/// counts as listed. Whether an unlisted one is caught is tested in the core.
fn listed_permit_tokens(case: &Value) -> Vec<AssetInfo> {
    let Some(Ask::Typed(json)) = ask(case, 11_155_111) else {
        return Vec::new();
    };
    let Ok(typed) = serde_json::from_slice::<Value>(&json) else {
        return Vec::new();
    };
    if typed["primaryType"] != "Permit" {
        return Vec::new();
    }
    typed["domain"]["verifyingContract"]
        .as_str()
        .and_then(|a| a.parse().ok())
        .map(|token| AssetInfo {
            token,
            symbol: "TOKEN".to_owned(),
            decimals: 6,
            listed: true,
        })
        .into_iter()
        .collect()
}

/// A Permit2 permit is signable only for the nonce Permit2 holds. The fixtures describe the
/// permit, not the chain, so the chain is taken to hold the nonce each permit names; the core
/// tests cover a permit for any other nonce.
fn permit2_reads_matching(case: &Value) -> Vec<vigil_core::policy::Permit2Read> {
    let Some(Ask::Typed(json)) = ask(case, 11_155_111) else {
        return Vec::new();
    };
    let Ok(typed) = serde_json::from_slice::<Value>(&json) else {
        return Vec::new();
    };
    let details = &typed["message"]["details"];
    let entries: Vec<&Value> = details
        .as_array()
        .map_or_else(|| vec![details], |a| a.iter().collect());
    let spender = typed["message"]["spender"]
        .as_str()
        .and_then(|a| a.parse().ok());
    entries
        .into_iter()
        .filter_map(|entry| {
            let token = entry["token"].as_str()?.parse().ok()?;
            let nonce: U256 = number(entry["nonce"].as_str()?);
            let mut result = vec![0_u8; 64];
            result.extend_from_slice(&nonce.to_be_bytes::<32>());
            Some(vigil_core::policy::Permit2Read {
                token,
                spender: spender?,
                result,
            })
        })
        .collect()
}

fn context(case: &Value, origin: Option<String>) -> SignContext {
    let head = case["state"]
        .get("block")
        .map(|b| vigil_core::policy::ChainHead {
            base_fee_per_gas: number(text(b, "base_fee_per_gas")),
            gas_limit: number(text(b, "gas_limit")).to::<u64>(),
            // `evaluate` takes its clock directly, so the block time is never read here.
            timestamp: 0,
        });
    SignContext {
        requester: origin.map_or(Requester::Wallet, |domain| Requester::Dapp { domain }),
        client_cautions: Vec::new(),
        assets: listed_permit_tokens(case),
        head,
        l1_fee_estimate: None,
        intent: None,
        vaults: vec![],
        permit2_reads: permit2_reads_matching(case),
    }
}

/// The verdict word of the fixture for a set of reasons: the worst level present.
fn verdict_of(reasons: &BTreeSet<&str>) -> &'static str {
    let worst = reasons.iter().map(|r| ReasonCode::level_of_wire(r)).max();
    match worst {
        None => "safe",
        Some(Level::Caution) => "caution",
        Some(Level::Red) => "blocked",
        Some(Level::Refused) => "refused",
    }
}

/// What the server would say about each spender a typed-data grant names: the spender
/// findings of the risk engine, which are none for a spender it has nothing against. The
/// engine's other findings reach the policy through `risk`.
fn spender_verdicts(
    request: &SignRequest,
    now: u64,
    signer: Address,
    risk: &[ReasonCode],
) -> Vec<RiskVerdict> {
    let SignRequest::TypedData { chain_id, json, .. } = request else {
        return Vec::new();
    };
    let Ok(summary) = decode::decode_typed_data(&DecodeContext::new(*chain_id, now, signer), json)
    else {
        return Vec::new();
    };
    let findings: Vec<ReasonCode> = risk
        .iter()
        .copied()
        .filter(|r| {
            matches!(
                r,
                ReasonCode::SpenderUnknown
                    | ReasonCode::SpenderYoung
                    | ReasonCode::UnverifiedContract
                    | ReasonCode::SpenderIsEoa
            )
        })
        .collect();
    let spenders = summary.spenders.into_iter().map(|address| RiskVerdict {
        address,
        role: RiskRole::Spender,
        reasons: findings.clone(),
    });
    spenders.collect()
}

fn outcome_reasons(outcome: &PolicyOutcome) -> Vec<ReasonCode> {
    match outcome {
        PolicyOutcome::Allowed => Vec::new(),
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

struct Run {
    /// Reasons left after the policy's own are removed.
    reasons: BTreeSet<String>,
    outcome: PolicyOutcome,
}

fn run(case: &Value) -> Run {
    run_with(case, true)
}

/// `answered` is whether the risk server has said anything about the spenders of a typed-data
/// grant. It only has anything to say when the fixture describes the chain.
fn run_with(case: &Value, answered: bool) -> Run {
    let chain_id: u64 = text(case, "chain_id").parse().unwrap();
    let now = case["context"]
        .get("now")
        .map_or(DEFAULT_NOW, |n| n.as_str().unwrap().parse().unwrap());
    let asked = ask(case, chain_id).expect("a signing request");
    let (_, origin) = rpc_request(case);
    let signer = address("0x00000000000000000000000000000000000A11cE");
    let wire = |codes: &[ReasonCode]| -> Vec<String> {
        codes.iter().map(|c| c.as_str().to_owned()).collect()
    };
    let (found, outcome): (Vec<String>, PolicyOutcome) = match &asked {
        Ask::Authorization(rlp) => {
            let decode_ctx = DecodeContext::new(chain_id, now, signer);
            let reasons = match decode_authorization(&decode_ctx, rlp) {
                Ok(summary) => summary.reasons(),
                Err(refusal) => refusal.reasons,
            };
            // The policy has no request kind for an authorization yet: the decoder's
            // verdict is the outcome.
            let blocked = reasons.iter().any(|r| r.level().blocks());
            let outcome = if blocked {
                PolicyOutcome::Blocked {
                    reasons: reasons.clone(),
                }
            } else {
                PolicyOutcome::Allowed
            };
            (wire(&reasons), outcome)
        }
        Ask::EthSign => {
            let refusal = decode::refuse_eth_sign();
            (
                wire(&refusal.reasons),
                PolicyOutcome::Blocked {
                    reasons: refusal.reasons,
                },
            )
        }
        other => {
            let request = match other {
                Ask::Transaction(tx) => SignRequest::Transaction {
                    signer: Signer::Derived { index: 0 },
                    chain_id,
                    tx: tx.clone(),
                },
                Ask::Personal(message) => SignRequest::PersonalMessage {
                    signer: Signer::Derived { index: 0 },
                    chain_id,
                    message: message.clone(),
                },
                Ask::Typed(json) => SignRequest::TypedData {
                    signer: Signer::Derived { index: 0 },
                    chain_id,
                    json: json.clone(),
                },
                Ask::EthSign | Ask::Authorization(_) => panic!("handled above"),
            };
            let risk = risk_reasons(case, chain_id, other, now);
            let spender_verdicts = if answered && case["state"].get("accounts").is_some() {
                spender_verdicts(&request, now, signer, &risk)
            } else {
                Vec::new()
            };
            let ctx = context(case, origin);
            let outcome = match evaluate(&Inputs {
                request: &request,
                context: &ctx,
                from: signer,
                now,
                simulation: None,
                risk: &risk,
                risk_verdicts: &spender_verdicts,
            }) {
                Ok((_, outcome)) => outcome,
                // A refusal before a summary exists is a blocked outcome with its reasons.
                Err(vigil_core::policy::SignError::Refused { reasons }) => {
                    PolicyOutcome::Blocked { reasons }
                }
                Err(other) => panic!("unexpected error {other:?}"),
            };
            (wire(&outcome_reasons(&outcome)), outcome)
        }
    };
    Run {
        reasons: found
            .into_iter()
            .filter(|r| !POLICY_REASONS.contains(&r.as_str()))
            .collect(),
        outcome,
    }
}

/// A Safe transaction signed as typed data is refused until the vault checks ship, so its
/// outcome is the same whatever the fixture says about the payload.
fn is_safe_tx(case: &Value) -> bool {
    match ask(case, 11_155_111) {
        Some(Ask::Typed(json)) => {
            serde_json::from_slice::<Value>(&json).is_ok_and(|v| v["primaryType"] == "SafeTx")
        }
        _ => false,
    }
}

fn is_signing_case(case: &Value) -> bool {
    let kind = text(case, "kind");
    if APP_KINDS.contains(&kind) {
        return false;
    }
    if kind == "walletconnect_request" {
        let method = case["input"]["params"]["request"]["method"].as_str();
        return method.is_some_and(|m| SIGNING_METHODS.contains(&m));
    }
    true
}

#[test]
fn every_signing_fixture_has_the_expected_verdict_and_reasons() {
    let mut checked = 0;
    let mut attacks = 0;
    let mut skipped = Vec::new();
    let mut failures = Vec::new();
    for (id, case) in cases() {
        if !is_signing_case(&case) || DROPPED_BY_APP.contains(&id.as_str()) {
            skipped.push(id);
            continue;
        }
        let safe_tx = is_safe_tx(&case);
        let mut expected: BTreeSet<&str> = if safe_tx {
            BTreeSet::from(["unsupported_typed_data"])
        } else {
            case["expected"]["reasons"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| r.as_str().unwrap())
                .collect()
        };
        let want = if safe_tx {
            "refused"
        } else {
            text(&case["expected"], "verdict")
        };
        if NEEDS_SIMULATION.contains(&id.as_str()) {
            assert!(expected.remove("intent_mismatch"), "{id}");
        }
        let result = run(&case);
        let found: BTreeSet<&str> = result.reasons.iter().map(String::as_str).collect();
        if found != expected {
            failures.push(format!(
                "{id}: reasons {found:?}, fixture says {expected:?}"
            ));
        }
        // `refused` and `blocked` are both unsignable; the reasons decide which word it is.
        // A reason raised by the intent check is red, which the reasons left here cannot show.
        let from_reasons = if NEEDS_SIMULATION.contains(&id.as_str()) {
            "blocked"
        } else {
            verdict_of(&found)
        };
        if from_reasons != want {
            failures.push(format!(
                "{id}: reasons make it {from_reasons}, fixture says {want}"
            ));
        }

        let attack = text(&case, "role") == "attack";
        let unsignable = matches!(result.outcome, PolicyOutcome::Blocked { .. });
        if attack {
            attacks += 1;
            // Cautions are signable after the intent card; everything else is not.
            if want != "caution" && !unsignable && !NEEDS_SIMULATION.contains(&id.as_str()) {
                failures.push(format!("{id}: an attack is signable: {:?}", result.outcome));
            }
        } else if unsignable && !safe_tx {
            failures.push(format!("{id}: a control is not signable"));
        }
        checked += 1;
    }
    assert!(
        failures.is_empty(),
        "{}",
        failures.join(
            "
"
        )
    );
    assert_eq!(checked, 50, "signing fixtures run");
    assert_eq!(attacks, 32, "attack fixtures run");
    assert_eq!(skipped.len(), 29, "fixtures decided by the app");
    // Everything left out is decided by the app, and the list is explicit so a new kind of
    // fixture cannot be skipped by accident.
    for id in &skipped {
        assert!(
            id.starts_with("a1-")
                || id.starts_with("a2-")
                || id.starts_with("a4-")
                || id.starts_with("a5-")
                || id.starts_with("d")
                || id.starts_with("control-address")
                || id.starts_with("control-qr")
                || id.starts_with("control-token")
                || id.starts_with("control-wc"),
            "unexpected skipped fixture {id}"
        );
    }
}

#[test]
fn a_safe_transaction_as_typed_data_is_refused_for_now() {
    let mut seen = 0;
    for (id, case) in cases() {
        if !is_signing_case(&case) || !is_safe_tx(&case) {
            continue;
        }
        let result = run(&case);
        assert!(
            matches!(&result.outcome, PolicyOutcome::Blocked { reasons }
                if reasons.contains(&ReasonCode::UnsupportedTypedData)),
            "{id}: got {:?}",
            result.outcome
        );
        seen += 1;
    }
    assert!(seen >= 3, "only {seen} Safe typed-data fixtures ran");
}

#[test]
fn a_decoded_spender_without_a_risk_answer_is_unknown() {
    for id in [
        "control-typed-permit2-single-exact",
        "control-typed-eip2612-exact-short",
    ] {
        let case = cases()
            .into_iter()
            .find(|(found, _)| found == id)
            .map(|(_, case)| case)
            .unwrap();
        let result = run_with(&case, false);
        let PolicyOutcome::Blocked { reasons, .. } = &result.outcome else {
            panic!("{id}: expected a block, got {:?}", result.outcome);
        };
        assert!(reasons.contains(&ReasonCode::SpenderUnknown), "{id}");
    }
}
