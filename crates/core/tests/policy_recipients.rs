#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! Every way a transaction can pay an address must put that address in front of the app, so
//! it is asked about, and must let a red answer about it block the request.

mod common;
mod policy_support;

use alloy_primitives::{Address, U256, address};
use common::{abi_bytes, call, selector, word_addr, word_u};
use policy_support::*;
use serde_json::json;
use vigil_core::policy::{PolicyOutcome, ReasonCode as R, SignRequest, Verdict};

const JUNK: Address = address!("00000000000000000000000000000000DeaDBeef");

fn tx_to(to: Address, data: &[u8]) -> SignRequest {
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(to), 0u64, data, 120_000, 3_000_000_000u64),
    }
}

fn phishing(address: Address) -> Verdict {
    verdict(&json!({
        "verdict": "risk",
        "chain_id": CHAIN.to_string(),
        "address": address.to_checksum(None),
        "role": "recipient",
        "level": "red",
        "kind": "eoa",
        "reasons": ["phishing_address"],
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    }))
}

fn multisend_entry(to: Address, data: &[u8]) -> Vec<u8> {
    let mut e = vec![0u8];
    e.extend_from_slice(to.as_slice());
    e.extend(word_u(0u64));
    e.extend(word_u(data.len()));
    e.extend_from_slice(data);
    e
}

/// Each way to pay BOB, as calldata a wallet could be asked to sign.
fn payments_to_bob() -> Vec<(&'static str, Address, Vec<u8>)> {
    let words = |ws: &[Vec<u8>]| ws.concat();
    let erc721_with_data = {
        let mut d = call(
            selector("safeTransferFrom(address,address,uint256,bytes)"),
            &[
                word_addr(ALICE),
                word_addr(BOB),
                word_u(1u64),
                word_u(128u64),
            ],
        );
        d.extend(abi_bytes(&[]));
        d
    };
    let erc1155_batch = {
        let mut d = call(
            selector("safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)"),
            &[
                word_addr(ALICE),
                word_addr(BOB),
                word_u(160u64),
                word_u(256u64),
                word_u(352u64),
            ],
        );
        d.extend(words(&[word_u(2u64), word_u(1u64), word_u(2u64)]));
        d.extend(words(&[word_u(2u64), word_u(1u64), word_u(1u64)]));
        d.extend(abi_bytes(&[]));
        d
    };
    let permit2_transfer = call(
        selector("transferFrom(address,address,uint160,address)"),
        &[
            word_addr(ALICE),
            word_addr(BOB),
            word_u(5u64),
            word_addr(USDC),
        ],
    );
    let multisend = {
        let mut d = call(selector("multiSend(bytes)"), &[word_u(32u64)]);
        d.extend(abi_bytes(&multisend_entry(USDC, &transfer_data(BOB, 5))));
        d
    };
    let swap = call(
        selector("exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))"),
        &[
            word_addr(USDC),
            word_addr(JUNK),
            word_u(3000u64),
            word_addr(BOB),
            word_u(5u64),
            word_u(1u64),
            word_u(0u64),
        ],
    );
    let collect = call(
        selector("collect((uint256,address,uint128,uint128))"),
        &[
            word_u(7u64),
            word_addr(BOB),
            word_u(U256::from(u128::MAX)),
            word_u(U256::from(u128::MAX)),
        ],
    );
    vec![
        ("safeTransferFrom with data", JUNK, erc721_with_data),
        ("safeBatchTransferFrom", JUNK, erc1155_batch),
        ("Permit2 transferFrom", decode_permit2(), permit2_transfer),
        ("multiSend", JUNK, multisend),
        ("exactInputSingle", JUNK, swap),
        ("collect", JUNK, collect),
    ]
}

fn decode_permit2() -> Address {
    address!("000000000022D473030F116dDEE9F6B43aC78BA3")
}

#[test]
fn every_payment_lists_its_recipient_for_the_app() {
    for (label, to, data) in payments_to_bob() {
        let p = run(&tx_to(to, &data), &[], &context()).unwrap();
        let listed = p.summary.calls.iter().any(|c| {
            c.args
                .iter()
                .any(|a| (a.path == "to" || a.path == "recipient") && a.value == BOB.to_string())
        });
        assert!(listed, "{label}: {:?}", p.summary.calls);
    }
}

#[test]
fn a_red_answer_about_any_payment_recipient_blocks_the_request() {
    for (label, to, data) in payments_to_bob() {
        let p = run(&tx_to(to, &data), &[phishing(BOB)], &context()).unwrap();
        let PolicyOutcome::Blocked { reasons } = &p.outcome else {
            panic!("{label}: {:?}", p.outcome);
        };
        assert!(
            reasons.contains(&R::PhishingAddress),
            "{label}: {reasons:?}"
        );
    }
}

#[test]
fn amounts_in_listed_payments_stay_exact() {
    let (_, to, data) = payments_to_bob().remove(2);
    let p = run(&tx_to(to, &data), &[], &context()).unwrap();
    let amount = p
        .summary
        .calls
        .iter()
        .flat_map(|c| &c.args)
        .find(|a| a.path == "amount")
        .unwrap();
    assert_eq!(amount.value, U256::from(5u64).to_string());
}

#[test]
fn a_payment_nobody_checked_the_recipient_of_is_incomplete() {
    for (label, to, data) in payments_to_bob() {
        let p = run(&tx_to(to, &data), &[], &context()).unwrap();
        let (PolicyOutcome::Caution { reasons } | PolicyOutcome::Blocked { reasons }) = &p.outcome
        else {
            panic!("{label}: {:?}", p.outcome);
        };
        assert!(reasons.contains(&R::RiskIncomplete), "{label}: {reasons:?}");
    }
}

#[test]
fn paying_yourself_needs_no_verdict() {
    let data = transfer_data(ALICE, 5);
    let p = run(&tx_to(USDC, &data), &[], &context()).unwrap();
    let said_incomplete = match &p.outcome {
        PolicyOutcome::Allowed => false,
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.contains(&R::RiskIncomplete),
    };
    assert!(!said_incomplete, "{:?}", p.outcome);
}
