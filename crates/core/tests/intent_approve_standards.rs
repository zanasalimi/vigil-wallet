#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! An approve intent is only met by a change of the same standard on the same asset: a token
//! allowance by an ERC-20 or Permit2 grant, one NFT by that token's approval, and an ERC-1155
//! by the grant over the whole contract. Everything else is a mismatch, whatever the contract.

mod common;
mod policy_support;

use alloy_primitives::{Address, U256, address};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::policy::{
    Asset, Intent, PolicyOutcome, Prepared, ReasonCode as R, SignContext, SignRequest,
};

const TOKEN: Address = address!("BC4CA0EdA7647A8aB7C2061c2E118A18a936f13D");
const OTHER_TOKEN: Address = address!("00000000000000000000000000000000DeaDBeef");
const ID: u64 = 5;

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn with_intent(intent: Intent) -> SignContext {
    let mut ctx = context();
    ctx.intent = Some(intent);
    ctx
}

fn grant_tx() -> SignRequest {
    let data = common::call(
        common::selector("setApprovalForAll(address,bool)"),
        &[common::word_addr(BOB), common::word_u(1u64)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(TOKEN), 0u64, &data, 90_000, 3_000_000_000u64),
    }
}

struct Change {
    standard: &'static str,
    token: String,
    token_id: Option<u64>,
    amount: Option<&'static str>,
    granted: bool,
}

fn change(standard: &'static str) -> Change {
    Change {
        standard,
        token: TOKEN.to_checksum(None),
        token_id: None,
        amount: None,
        granted: true,
    }
}

fn mismatches(intent: Intent, change: Change) -> bool {
    let request = grant_tx();
    let mut body = body_for(&request, json!([]));
    body["approvals"] = json!([{
        "standard": change.standard,
        "token": change.token,
        "spender": BOB.to_checksum(None),
        "token_id": change.token_id.map(|id| id.to_string()),
        "amount": change.amount,
        "granted": change.granted
    }]);
    let p = run(
        &request,
        &[verdict(&body), clean_target(TOKEN)],
        &with_intent(intent),
    )
    .unwrap();
    reasons(&p).contains(&R::IntentMismatch)
}

fn erc20_intent() -> Intent {
    Intent::Approve {
        asset: Asset::Erc20 { token: TOKEN },
        amount: None,
    }
}

fn erc721_intent() -> Intent {
    Intent::Approve {
        asset: Asset::Erc721 {
            token: TOKEN,
            token_id: U256::from(ID),
        },
        amount: None,
    }
}

fn erc1155_intent() -> Intent {
    Intent::Approve {
        asset: Asset::Erc1155 {
            token: TOKEN,
            token_id: U256::from(ID),
        },
        amount: None,
    }
}

fn single_nft() -> Change {
    Change {
        token_id: Some(ID),
        ..change("erc721")
    }
}

#[test]
fn a_token_allowance_intent_is_met_by_an_erc20_or_permit2_grant() {
    assert!(!mismatches(erc20_intent(), change("erc20")));
    assert!(!mismatches(erc20_intent(), change("permit2")));
}

#[test]
fn a_token_allowance_intent_is_not_met_by_any_nft_standard() {
    for standard in ["erc721", "erc721_all", "erc1155_all"] {
        assert!(mismatches(erc20_intent(), change(standard)), "{standard}");
    }
    assert!(mismatches(erc20_intent(), single_nft()));
}

#[test]
fn a_single_nft_intent_is_met_only_by_that_tokens_approval() {
    assert!(!mismatches(erc721_intent(), single_nft()));
}

#[test]
fn a_single_nft_intent_is_not_met_by_another_id_or_a_missing_id() {
    for token_id in [Some(ID + 1), Some(0), Some(u64::MAX), None] {
        let wrong = Change {
            token_id,
            ..change("erc721")
        };
        assert!(mismatches(erc721_intent(), wrong), "{token_id:?}");
    }
}

#[test]
fn a_single_nft_intent_is_not_met_by_any_other_standard() {
    for standard in ["erc20", "permit2", "erc721_all", "erc1155_all"] {
        let other = Change {
            token_id: Some(ID),
            ..change(standard)
        };
        assert!(mismatches(erc721_intent(), other), "{standard}");
    }
}

#[test]
fn an_erc1155_intent_is_met_only_by_the_grant_over_the_whole_contract() {
    assert!(!mismatches(erc1155_intent(), change("erc1155_all")));
    for standard in ["erc20", "permit2", "erc721_all"] {
        assert!(mismatches(erc1155_intent(), change(standard)), "{standard}");
    }
    assert!(mismatches(erc1155_intent(), single_nft()));
}

#[test]
fn an_erc1155_intent_does_not_depend_on_the_id_the_change_reports() {
    let with_id = Change {
        token_id: Some(ID + 1),
        ..change("erc1155_all")
    };
    assert!(!mismatches(erc1155_intent(), with_id));
}

#[test]
fn every_intent_needs_the_same_contract() {
    let elsewhere = |standard| Change {
        token: OTHER_TOKEN.to_checksum(None),
        token_id: Some(ID),
        ..change(standard)
    };
    assert!(mismatches(erc20_intent(), elsewhere("erc20")));
    assert!(mismatches(erc20_intent(), elsewhere("permit2")));
    assert!(mismatches(erc721_intent(), elsewhere("erc721")));
    assert!(mismatches(erc1155_intent(), elsewhere("erc1155_all")));
}

#[test]
fn the_contract_is_compared_whatever_the_case_of_its_address() {
    let spelled = |token: String, standard| Change {
        token,
        token_id: Some(ID),
        ..change(standard)
    };
    for token in [format!("{TOKEN:#x}"), TOKEN.to_checksum(None)] {
        assert!(!mismatches(erc20_intent(), spelled(token.clone(), "erc20")));
        assert!(!mismatches(
            erc721_intent(),
            spelled(token.clone(), "erc721")
        ));
        assert!(!mismatches(erc1155_intent(), spelled(token, "erc1155_all")));
    }
}

#[test]
fn a_native_intent_is_never_an_approval() {
    let native = Intent::Approve {
        asset: Asset::Native,
        amount: None,
    };
    for standard in ["erc20", "permit2", "erc721", "erc721_all", "erc1155_all"] {
        assert!(mismatches(native.clone(), change(standard)), "{standard}");
    }
}

#[test]
fn a_change_that_takes_an_approval_away_is_not_the_one_the_user_asked_for() {
    for (intent, standard) in [(erc20_intent(), "erc20"), (erc1155_intent(), "erc1155_all")] {
        let revoked = Change {
            granted: false,
            ..change(standard)
        };
        assert!(mismatches(intent, revoked), "{standard}");
    }
}

#[test]
fn the_stated_limit_is_met_at_the_limit_and_missed_one_above_it() {
    let limited = |limit: u64| Intent::Approve {
        asset: Asset::Erc20 { token: TOKEN },
        amount: Some(U256::from(limit)),
    };
    let granting = |amount| Change {
        amount: Some(amount),
        ..change("erc20")
    };
    assert!(!mismatches(limited(500), granting("500")));
    assert!(!mismatches(limited(500), granting("499")));
    assert!(mismatches(limited(500), granting("501")));
    assert!(
        mismatches(limited(500), change("erc20")),
        "no amount to compare"
    );
}

fn permit_for(token: Address) -> SignRequest {
    let mut v: Value = serde_json::from_str(&common::json_fixture("permit2_single.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN.to_string());
    v["message"]["details"]["token"] = json!(token.to_string());
    v["message"]["details"]["amount"] = json!("500");
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

#[test]
fn a_permit_is_met_only_by_an_erc20_intent_for_its_own_token() {
    let request = permit_for(TOKEN);
    let judge = |intent| {
        let p = run(&request, &[clean_target(TOKEN)], &with_intent(intent)).unwrap();
        reasons(&p).contains(&R::IntentMismatch)
    };
    assert!(!judge(erc20_intent()));
    assert!(judge(Intent::Approve {
        asset: Asset::Erc20 { token: OTHER_TOKEN },
        amount: None,
    }));
    assert!(judge(erc721_intent()));
    assert!(judge(erc1155_intent()));
}
