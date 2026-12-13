#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! A Permit2 permit is honoured only for the nonce Permit2 holds for the owner, the token and
//! the spender. A permit signed for any other nonce is one the user cannot see being used:
//! it was consumed already, or it waits for a later nonce so that revoking now does not end it.

mod common;
mod policy_support;

use alloy_primitives::{Address, U256, address, keccak256};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::approvals::permit2_allowance_reads;
use vigil_core::decode::{Call, decode_calldata};
use vigil_core::policy::{Permit2Read, PolicyOutcome, ReasonCode as R, SignContext, SignRequest};

const PERMIT2: Address = address!("000000000022D473030F116dDEE9F6B43aC78BA3");

fn permit(nonce: u64) -> Value {
    let mut v: Value = serde_json::from_str(&common::json_fixture("permit2_single.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN);
    v["message"]["details"]["amount"] = json!("1000000");
    v["message"]["details"]["nonce"] = json!(nonce.to_string());
    v["message"]["spender"] = json!(BOB.to_string());
    v["message"]["details"]["token"] = json!(USDC.to_string());
    v["message"]["details"]["expiration"] = json!((NOW + 3600).to_string());
    v["message"]["sigDeadline"] = json!((NOW + 1800).to_string());
    v
}

fn batch(nonces: [u64; 2]) -> Value {
    let mut v = permit(0);
    v["types"]["PermitBatch"] = json!([
        { "name": "details", "type": "PermitDetails[]" },
        { "name": "spender", "type": "address" },
        { "name": "sigDeadline", "type": "uint256" }
    ]);
    v["primaryType"] = json!("PermitBatch");
    let one = |token: &str, nonce: u64| {
        json!({
            "token": token,
            "amount": "1000000",
            "expiration": (NOW + 3600).to_string(),
            "nonce": nonce.to_string(),
        })
    };
    v["message"]["details"] = json!([
        one(&USDC.to_string(), nonces[0]),
        one(&BOB.to_string(), nonces[1]),
    ]);
    v
}

fn request(v: &Value) -> SignRequest {
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

/// `allowance(owner, token, spender)` returns amount, expiration and nonce, one word each.
fn allowance(nonce: u64) -> Vec<u8> {
    let mut out = vec![0_u8; 96];
    out[64..].copy_from_slice(&U256::from(nonce).to_be_bytes::<32>());
    out
}

fn read(token: Address, nonce: u64) -> Permit2Read {
    Permit2Read {
        token,
        spender: BOB,
        result: allowance(nonce),
    }
}

fn with(reads: Vec<Permit2Read>) -> SignContext {
    SignContext {
        permit2_reads: reads,
        ..context()
    }
}

fn blocked_for_nonce(p: &vigil_core::policy::Prepared) -> bool {
    matches!(&p.outcome, PolicyOutcome::Blocked { reasons } if reasons.contains(&R::Permit2NonceUnverified))
}

#[test]
fn a_permit_for_the_nonce_permit2_holds_is_not_blocked_for_its_nonce() {
    let p = run(&request(&permit(7)), &[], &with(vec![read(USDC, 7)])).unwrap();
    assert!(!blocked_for_nonce(&p), "{:?}", p.outcome);
}

#[test]
fn a_permit_for_any_other_nonce_is_blocked() {
    for nonce in [6, 8, 0, u64::MAX >> 17] {
        let p = run(&request(&permit(nonce)), &[], &with(vec![read(USDC, 7)])).unwrap();
        assert!(blocked_for_nonce(&p), "{nonce}: {:?}", p.outcome);
    }
}

#[test]
fn a_permit_without_a_read_is_blocked_rather_than_trusted() {
    let p = run(&request(&permit(0)), &[], &with(vec![])).unwrap();
    assert!(blocked_for_nonce(&p), "{:?}", p.outcome);
}

#[test]
fn a_read_for_another_spender_or_token_does_not_count() {
    let wrong_spender = Permit2Read {
        spender: ALICE,
        ..read(USDC, 0)
    };
    let p = run(&request(&permit(0)), &[], &with(vec![wrong_spender])).unwrap();
    assert!(blocked_for_nonce(&p));
    let p = run(&request(&permit(0)), &[], &with(vec![read(BOB, 0)])).unwrap();
    assert!(blocked_for_nonce(&p));
}

#[test]
fn a_read_that_is_not_three_clean_words_is_blocked() {
    let mut dirty = allowance(0);
    dirty[64] = 1;
    for result in [vec![], vec![0; 95], vec![0; 97], dirty] {
        let reads = vec![Permit2Read {
            result,
            ..read(USDC, 0)
        }];
        let p = run(&request(&permit(0)), &[], &with(reads)).unwrap();
        assert!(blocked_for_nonce(&p));
    }
}

#[test]
fn every_entry_of_a_batch_needs_its_own_matching_read() {
    let v = batch([3, 5]);
    let both = vec![read(USDC, 3), read(BOB, 5)];
    assert!(!blocked_for_nonce(
        &run(&request(&v), &[], &with(both)).unwrap()
    ));
    let one_wrong = vec![read(USDC, 3), read(BOB, 4)];
    assert!(blocked_for_nonce(
        &run(&request(&v), &[], &with(one_wrong)).unwrap()
    ));
    let one_missing = vec![read(USDC, 3)];
    assert!(blocked_for_nonce(
        &run(&request(&v), &[], &with(one_missing)).unwrap()
    ));
}

#[test]
fn the_reads_to_make_are_one_allowance_call_per_entry_and_none_for_other_requests() {
    let owner = ALICE;
    let calls = permit2_allowance_reads(permit(7).to_string().as_bytes(), CHAIN, owner).unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!((calls[0].token, calls[0].spender), (USDC, BOB));
    assert_eq!(calls[0].to, PERMIT2);
    let selector = &keccak256("allowance(address,address,address)")[..4];
    assert_eq!(&calls[0].data[..4], selector);
    assert_eq!(calls[0].data.len(), 4 + 96);
    assert_eq!(&calls[0].data[16..36], owner.as_slice());
    assert_eq!(&calls[0].data[48..68], USDC.as_slice());
    assert_eq!(&calls[0].data[80..100], BOB.as_slice());

    let two = permit2_allowance_reads(batch([1, 2]).to_string().as_bytes(), CHAIN, owner).unwrap();
    assert_eq!(two.len(), 2);

    let mut other: Value =
        serde_json::from_str(&common::json_fixture("eip2612_permit.json")).unwrap();
    other["domain"]["chainId"] = json!(CHAIN);
    other["message"]["owner"] = json!(owner.to_string());
    other["message"]["spender"] = json!(BOB.to_string());
    other["message"]["value"] = json!("1");
    other["message"]["deadline"] = json!((NOW + 3600).to_string());
    assert!(
        permit2_allowance_reads(other.to_string().as_bytes(), CHAIN, owner)
            .unwrap()
            .is_empty()
    );
    assert!(permit2_allowance_reads(b"not json", CHAIN, owner).is_err());
}

#[test]
fn a_wrong_chain_has_no_reads_to_trust() {
    assert!(permit2_allowance_reads(permit(0).to_string().as_bytes(), CHAIN + 1, ALICE).is_err());
}

#[test]
fn the_unordered_invalidation_decodes_and_is_not_a_grant() {
    // Nonce 300 sits in word 1 at bit 44.
    let mut data = keccak256("invalidateUnorderedNonces(uint256,uint256)")[..4].to_vec();
    data.extend_from_slice(&U256::from(1_u8).to_be_bytes::<32>());
    data.extend_from_slice(&(U256::from(1_u8) << 44_usize).to_be_bytes::<32>());
    let decoded = decode_calldata(&data);
    assert_eq!(
        decoded,
        Call::Permit2InvalidateUnorderedNonces {
            word_pos: U256::from(1_u8),
            mask: U256::from(1_u8) << 44_usize,
        }
    );
}
