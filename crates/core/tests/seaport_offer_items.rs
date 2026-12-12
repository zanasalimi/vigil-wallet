#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! An offer item that names an NFT contract moves money when the contract is the coin or a
//! token the core lists, because Seaport's call fits an ERC-20 transfer. Every NFT item type,
//! criteria forms included, has to turn such an order red whatever the rest of it looks like.

mod common;
mod policy_support;

use alloy_primitives::{Address, address};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::policy::{PolicyOutcome, Prepared, ReasonCode, SignRequest, Verdict};

const SEAPORT: Address = address!("0000000000000068F116a894984e2DB1123eB395");
const COLLECTION: Address = address!("BC4CA0EdA7647A8aB7C2061c2E118A18a936f13D");
const WETH: Address = address!("7b79995e5f793A07Bc00c21412e50Ecae098E7f9");
/// Listed on mainnet only, so it is an ordinary contract on the test chain.
const MAINNET_USDC: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const NFT_ITEM_TYPES: [&str; 4] = ["2", "3", "4", "5"];
const ONE_ETH: &str = "1000000000000000000";

fn reasons(p: &Prepared) -> Vec<ReasonCode> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn order(offer: Vec<Value>) -> SignRequest {
    let mut v: Value = serde_json::from_str(&common::json_fixture("seaport_listing.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN.to_string());
    v["message"]["offerer"] = json!(ALICE.to_string());
    v["message"]["startTime"] = json!("0");
    v["message"]["endTime"] = json!((NOW + 3_600).to_string());
    v["message"]["offer"] = json!(offer);
    v["message"]["consideration"] = json!([{
        "itemType": "0",
        "token": Address::ZERO.to_string(),
        "identifierOrCriteria": "0",
        "startAmount": ONE_ETH,
        "endAmount": ONE_ETH,
        "recipient": ALICE.to_string()
    }]);
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

fn nft_item(item_type: &str, token: &str) -> Value {
    json!({
        "itemType": item_type,
        "token": token,
        "identifierOrCriteria": "7",
        "startAmount": "1",
        "endAmount": "1"
    })
}

fn judge(offer: Vec<Value>) -> Prepared {
    let verdicts: Vec<Verdict> = vec![target_with(SEAPORT, &[])];
    run(&order(offer), &verdicts, &context()).unwrap()
}

fn is_red_for_no_payment(p: &Prepared) -> bool {
    matches!(p.outcome, PolicyOutcome::Blocked { .. })
        && reasons(p).contains(&ReasonCode::OrderNoPayment)
}

#[test]
fn every_nft_item_type_naming_the_zero_address_is_red() {
    for item_type in NFT_ITEM_TYPES {
        let p = judge(vec![nft_item(item_type, &Address::ZERO.to_string())]);
        assert!(
            is_red_for_no_payment(&p),
            "type {item_type}: {:?}",
            p.outcome
        );
    }
}

#[test]
fn every_nft_item_type_naming_a_listed_token_is_red() {
    for token in [USDC, WETH] {
        for item_type in NFT_ITEM_TYPES {
            let p = judge(vec![nft_item(item_type, &token.to_string())]);
            assert!(
                is_red_for_no_payment(&p),
                "type {item_type} of {token}: {:?}",
                p.outcome
            );
        }
    }
}

#[test]
fn the_listed_token_is_recognised_whatever_the_case_of_its_address() {
    let checksummed = USDC.to_string();
    let lowercase = format!("{USDC:#x}");
    let uppercase = format!("0x{}", checksummed[2..].to_uppercase());
    for spelling in [checksummed, lowercase, uppercase] {
        for item_type in NFT_ITEM_TYPES {
            let p = judge(vec![nft_item(item_type, &spelling)]);
            assert!(
                is_red_for_no_payment(&p),
                "type {item_type} spelled {spelling}: {:?}",
                p.outcome
            );
        }
    }
}

#[test]
fn one_posing_item_among_real_nfts_turns_the_whole_order_red() {
    let real = nft_item("2", &COLLECTION.to_string());
    for item_type in NFT_ITEM_TYPES {
        let posing = nft_item(item_type, &USDC.to_string());
        for offer in [
            vec![real.clone(), posing.clone()],
            vec![posing.clone(), real.clone()],
        ] {
            let p = judge(offer);
            assert!(
                is_red_for_no_payment(&p),
                "type {item_type}: {:?}",
                p.outcome
            );
        }
    }
}

#[test]
fn a_posing_item_hidden_behind_a_money_item_is_still_red() {
    let money = json!({
        "itemType": "0",
        "token": Address::ZERO.to_string(),
        "identifierOrCriteria": "0",
        "startAmount": "1",
        "endAmount": "1"
    });
    let p = judge(vec![money, nft_item("5", &USDC.to_string())]);
    assert!(is_red_for_no_payment(&p), "{:?}", p.outcome);
}

#[test]
fn an_nft_item_of_a_real_collection_is_not_flagged_as_posing() {
    for item_type in NFT_ITEM_TYPES {
        let p = judge(vec![nft_item(item_type, &COLLECTION.to_string())]);
        assert!(
            !reasons(&p).contains(&ReasonCode::OrderNoPayment),
            "type {item_type}: {:?}",
            p.outcome
        );
    }
}

#[test]
fn a_token_listed_on_another_chain_is_an_ordinary_contract_here() {
    for item_type in NFT_ITEM_TYPES {
        let p = judge(vec![nft_item(item_type, &MAINNET_USDC.to_string())]);
        assert!(
            !reasons(&p).contains(&ReasonCode::OrderNoPayment),
            "type {item_type}: {:?}",
            p.outcome
        );
    }
}

#[test]
fn an_item_type_past_criteria_erc1155_is_refused_not_read_as_an_nft() {
    let outcome = run(
        &order(vec![nft_item("6", &USDC.to_string())]),
        &[target_with(SEAPORT, &[])],
        &context(),
    );
    assert!(outcome.is_err(), "{:?}", outcome.map(|p| p.outcome));
}
