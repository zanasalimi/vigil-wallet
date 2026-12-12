#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! Drainer shapes that reach the policy with nothing but the core to stop them: no verdict, or
//! a verdict whose finding has to survive into the outcome. Each one must end up blocked.

mod common;
mod policy_support;

use alloy_primitives::{Address, address};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::policy::{PolicyOutcome, Prepared, ReasonCode as R, SignRequest, Verdict};

/// A token nobody listed, standing in for one the attacker deployed a minute ago.
const JUNK: Address = address!("00000000000000000000000000000000DeaDBeef");

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn blocked(p: &Prepared) -> bool {
    matches!(p.outcome, PolicyOutcome::Blocked { .. })
}

fn tx_to(to: Address, data: &[u8]) -> SignRequest {
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(to), 0u64, data, 90_000, 3_000_000_000u64),
    }
}

fn risk_verdict(address: Address, role: &str, reasons: &[&str]) -> Verdict {
    verdict(&json!({
        "verdict": "risk",
        "chain_id": CHAIN.to_string(),
        "address": address.to_checksum(None),
        "role": role,
        "level": "red",
        "kind": "eoa",
        "reasons": reasons,
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    }))
}

fn set_approval_for_all(operator: Address) -> SignRequest {
    let data = common::call(
        common::selector("setApprovalForAll(address,bool)"),
        &[common::word_addr(operator), common::word_u(1u64)],
    );
    tx_to(JUNK, &data)
}

#[test]
fn an_operator_grant_to_an_operator_nobody_vouched_for_is_red_without_the_server() {
    let p = run(&set_approval_for_all(BOB), &[], &context()).unwrap();
    assert!(reasons(&p).contains(&R::SpenderUnknown), "{:?}", p.outcome);
    assert!(
        blocked(&p),
        "setApprovalForAll to an unknown operator: {:?}",
        p.outcome
    );
}

#[test]
fn an_operator_grant_to_a_young_unverified_operator_is_red() {
    let verdict = risk_verdict(BOB, "spender", &["spender_young", "unverified_contract"]);
    let p = run(&set_approval_for_all(BOB), &[verdict], &context()).unwrap();
    assert!(
        blocked(&p),
        "setApprovalForAll to a fresh contract: {:?}",
        p.outcome
    );
}

#[test]
fn an_operator_grant_to_a_vouched_for_operator_stays_a_caution() {
    let clean = verdict(&json!({
        "verdict": "risk",
        "chain_id": CHAIN.to_string(),
        "address": BOB.to_checksum(None),
        "role": "spender",
        "level": "green",
        "kind": "contract",
        "reasons": [],
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    }));
    let p = run(&set_approval_for_all(BOB), &[clean], &context()).unwrap();
    assert!(!blocked(&p), "{:?}", p.outcome);
    assert!(reasons(&p).contains(&R::ApprovalForAll));
}

#[test]
fn an_erc777_operator_grant_is_read_as_a_grant_and_red_for_an_unknown_operator() {
    let data = common::call(
        common::selector("authorizeOperator(address)"),
        &[common::word_addr(BOB)],
    );
    let p = run(&tx_to(JUNK, &data), &[], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::SpenderUnknown),
        "authorizeOperator gives BOB every token of the holder, so BOB needs a verdict: {:?}",
        p.outcome
    );
    assert!(blocked(&p), "{:?}", p.outcome);
}

#[test]
fn a_red_verdict_about_the_recipient_of_a_token_send_blocks_it() {
    let request = token_send(USDC, 5);
    let simulation = verdict(&body_for(&request, json!([erc20_delta(USDC, "-5")])));
    let recipient = risk_verdict(BOB, "recipient", &["phishing_address"]);
    let p = run(&request, &[simulation, recipient], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::PhishingAddress),
        "the server named BOB a phishing address and the sheet must say so: {:?}",
        p.outcome
    );
    assert!(blocked(&p), "{:?}", p.outcome);
}

fn seaport_for_junk() -> Value {
    let mut v: Value = serde_json::from_str(&common::json_fixture("seaport_listing.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN.to_string());
    v["message"]["offerer"] = json!(ALICE.to_string());
    v["message"]["endTime"] = json!((NOW + 3_600).to_string());
    v["message"]["consideration"] = json!([{
        "itemType": "1",
        "token": JUNK.to_string(),
        "identifierOrCriteria": "0",
        "startAmount": "1",
        "endAmount": "1",
        "recipient": ALICE.to_string()
    }]);
    v
}

#[test]
fn a_listing_paid_only_in_a_token_nobody_listed_pays_nothing() {
    let request = SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: seaport_for_junk().to_string().into_bytes(),
    };
    let p = run(&request, &[], &context()).unwrap();
    assert!(
        blocked(&p),
        "an NFT listed for one unit of an unknown token is a giveaway: {:?}",
        p.outcome
    );
}
