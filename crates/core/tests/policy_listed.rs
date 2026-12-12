#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! Which tokens count as known comes from the list compiled into the core. What the app says
//! about a token can be shown, marked as unchecked, and never earns trust.

mod common;
mod policy_support;

use alloy_primitives::{Address, address};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::policy::{
    AssetInfo, PolicyOutcome, Prepared, ReasonCode as R, SignContext, SignRequest, Verdict,
};

/// Not on any list, so only the app's word says anything about it.
const MADE_UP: Address = address!("00000000000000000000000000000000000C0FFE");

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn claims(token: Address, symbol: &str, decimals: u8, listed: bool) -> SignContext {
    let mut ctx = context();
    ctx.assets = vec![AssetInfo {
        token,
        symbol: symbol.into(),
        decimals,
        listed,
    }];
    ctx
}

fn send_verdict(request: &SignRequest, token: Address, amount: u64) -> Verdict {
    verdict(&body_for(
        request,
        json!([erc20_delta(token, &format!("-{amount}"))]),
    ))
}

#[test]
fn a_token_the_app_calls_listed_but_the_core_does_not_know_is_unknown() {
    let request = token_send(MADE_UP, 5);
    let v = send_verdict(&request, MADE_UP, 5);
    let p = run(&request, &[v], &claims(MADE_UP, "COOL", 18, true)).unwrap();
    assert!(
        reasons(&p).contains(&R::UnknownTokenOutflow),
        "{:?}",
        p.outcome
    );
}

#[test]
fn a_token_on_the_compiled_list_is_known_whatever_the_app_says() {
    let request = token_send(USDC, 1_500_000);
    for ctx in [
        claims(USDC, "USDC", 6, false),
        SignContext {
            assets: vec![],
            ..context()
        },
    ] {
        let v = send_verdict(&request, USDC, 1_500_000);
        let p = run(&request, &[v, clean_recipient(BOB)], &ctx).unwrap();
        assert_eq!(p.outcome, PolicyOutcome::Allowed, "{:?}", reasons(&p));
    }
}

#[test]
fn the_symbol_and_decimals_of_a_listed_token_come_from_the_core() {
    let request = token_send(USDC, 1_500_000);
    let p = run(&request, &[], &claims(USDC, "SCAM", 18, true)).unwrap();
    let amount = p.summary.transaction.unwrap().transfer.unwrap().amount;
    assert_eq!(amount.display.as_deref(), Some("1.5 USDC"));
    assert!(amount.metadata_verified);
}

#[test]
fn what_the_app_says_about_an_unlisted_token_is_shown_but_marked() {
    let request = token_send(MADE_UP, 5);
    let p = run(&request, &[], &claims(MADE_UP, "COOL", 0, true)).unwrap();
    let amount = p.summary.transaction.unwrap().transfer.unwrap().amount;
    assert_eq!(amount.display.as_deref(), Some("5 COOL"));
    assert!(!amount.metadata_verified);
}

fn permit_for(token: Address) -> Value {
    let mut v: Value = serde_json::from_str(&common::json_fixture("eip2612_permit.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN);
    v["domain"]["verifyingContract"] = json!(token.to_string());
    v["message"]["owner"] = json!(ALICE.to_string());
    v["message"]["spender"] = json!(BOB.to_string());
    v["message"]["value"] = json!("1500000");
    v["message"]["deadline"] = json!((NOW + 3_600).to_string());
    v
}

fn permit_request(v: &Value) -> SignRequest {
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

#[test]
fn a_permit_is_judged_by_the_compiled_list_not_the_apps_flag() {
    let made_up = permit_request(&permit_for(MADE_UP));
    let p = run(&made_up, &[], &claims(MADE_UP, "COOL", 18, true)).unwrap();
    assert!(
        reasons(&p).contains(&R::UnknownVerifyingContract),
        "{:?}",
        p.outcome
    );

    let listed = permit_request(&permit_for(USDC));
    let p = run(&listed, &[], &claims(USDC, "USDC", 6, false)).unwrap();
    assert!(
        !reasons(&p).contains(&R::UnknownVerifyingContract),
        "{:?}",
        p.outcome
    );
    let grant = &p.summary.typed_data.unwrap().grants[0];
    assert_eq!(grant.amount.display.as_deref(), Some("1.5 USDC"));
    assert!(grant.amount.metadata_verified);
}

fn revoke_of(token: Address) -> SignRequest {
    let data = common::call(
        common::selector("approve(address,uint256)"),
        &[common::word_addr(BOB), common::word_u(0u64)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(token), 0u64, &data, 60_000, 3_000_000_000u64),
    }
}

fn removal_of(request: &SignRequest, token: Address) -> Verdict {
    let mut body = body_for(request, json!([]));
    body["approvals"] = json!([{
        "standard": "erc20", "token": token.to_checksum(None), "spender": BOB.to_checksum(None),
        "token_id": null, "amount": "0", "granted": false
    }]);
    verdict(&body)
}

#[test]
fn the_one_tap_revoke_rests_on_the_compiled_list() {
    let on_list = revoke_of(USDC);
    let v = removal_of(&on_list, USDC);
    let p = run(&on_list, &[v], &claims(USDC, "USDC", 6, false)).unwrap();
    assert_eq!(p.outcome, PolicyOutcome::Allowed, "{:?}", reasons(&p));

    let made_up = revoke_of(MADE_UP);
    let v = removal_of(&made_up, MADE_UP);
    let p = run(&made_up, &[v], &claims(MADE_UP, "COOL", 18, true)).unwrap();
    assert_ne!(p.outcome, PolicyOutcome::Allowed);
}
