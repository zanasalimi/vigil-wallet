#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! The clock the policy judges by. The system clock can be wrong in either direction, so the
//! newest block time the app saw is held against it, and each check takes the reading that
//! is worse for the request.

mod common;
mod policy_support;

use alloy_primitives::U256;
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::policy::{
    ChainHead, PolicyOutcome, PrepareInputs, Prepared, ReasonCode as R, SignContext, SignRequest,
    Verdict, prepare,
};

const DAY: u64 = 86_400;

fn context_at(block_time: Option<u64>) -> SignContext {
    SignContext {
        head: block_time.map(|timestamp| ChainHead {
            base_fee_per_gas: U256::from(BASE_FEE),
            gas_limit: BLOCK_GAS,
            timestamp,
        }),
        ..context()
    }
}

fn prepare_at(
    system_now: u64,
    block_time: Option<u64>,
    request: &SignRequest,
    verdicts: &[Verdict],
) -> Prepared {
    // The app also asks about the contract it sends to.
    let mut verdicts = verdicts.to_vec();
    verdicts.push(clean_target(BOB));
    prepare(&PrepareInputs {
        request,
        verdicts: &verdicts,
        context: &context_at(block_time),
        from: ALICE,
        anchor: &anchor(),
        now: system_now,
    })
    .unwrap()
}

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn plain_send() -> (SignRequest, Verdict) {
    matching_native(5)
}

// The verdict in `header` is valid from NOW - 10 until NOW + 50.

#[test]
fn a_block_time_past_the_verdicts_expiry_expires_it_whatever_the_system_clock_says() {
    let (request, v) = plain_send();
    let fresh = prepare_at(NOW, Some(NOW), &request, std::slice::from_ref(&v));
    assert_eq!(
        fresh.outcome,
        PolicyOutcome::Allowed,
        "{:?}",
        reasons(&fresh)
    );

    let behind = prepare_at(NOW, Some(NOW + 100), &request, &[v]);
    assert!(
        reasons(&behind).contains(&R::VerdictUnavailable),
        "{:?}",
        behind.outcome
    );
}

#[test]
fn a_block_time_behind_the_system_clock_cannot_revive_an_expired_verdict() {
    let (request, v) = plain_send();
    let p = prepare_at(NOW + 100, Some(NOW), &request, &[v]);
    assert!(
        reasons(&p).contains(&R::VerdictUnavailable),
        "{:?}",
        p.outcome
    );
}

fn permit(deadline: u64) -> SignRequest {
    let mut v: Value = serde_json::from_str(&common::json_fixture("eip2612_permit.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN);
    v["domain"]["verifyingContract"] = json!(USDC.to_string());
    v["message"]["owner"] = json!(ALICE.to_string());
    v["message"]["spender"] = json!(BOB.to_string());
    v["message"]["value"] = json!("1000000");
    v["message"]["deadline"] = json!(deadline.to_string());
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

#[test]
fn a_system_clock_set_far_ahead_cannot_make_a_long_permit_look_short() {
    let p = prepare_at(NOW + 40 * DAY, Some(NOW), &permit(NOW + 50 * DAY), &[]);
    assert!(reasons(&p).contains(&R::FarExpiry), "{:?}", p.outcome);
}

#[test]
fn a_block_time_ahead_of_the_system_clock_cannot_make_a_long_permit_look_short() {
    let p = prepare_at(NOW, Some(NOW + 2 * DAY), &permit(NOW + 31 * DAY), &[]);
    assert!(reasons(&p).contains(&R::FarExpiry), "{:?}", p.outcome);
}

#[test]
fn without_a_block_time_the_system_clock_alone_decides() {
    let p = prepare_at(NOW, None, &permit(NOW + 29 * DAY), &[]);
    assert!(!reasons(&p).contains(&R::FarExpiry), "{:?}", p.outcome);
    let p = prepare_at(NOW, None, &permit(NOW + 31 * DAY), &[]);
    assert!(reasons(&p).contains(&R::FarExpiry), "{:?}", p.outcome);
}
