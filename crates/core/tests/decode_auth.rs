#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::cast_possible_truncation,
    reason = "test code asserts by panicking"
)]

mod common;

use alloy_primitives::{Address, address};
use common::*;
use vigil_core::decode::{DecodeContext, ReasonCode, Severity, decode_authorization};

const DELEGATE: Address = address!("00000000000000000000000000000000DeaDBeef");

fn auth(chain: u64, delegate: Address) -> Vec<u8> {
    rlp_list(&[rlp_u(chain), rlp_bytes(delegate.as_slice()), rlp_u(0u64)])
}

#[test]
fn unlisted_delegate_is_refused() {
    let err = decode_authorization(&ctx(1), &auth(1, DELEGATE)).unwrap_err();
    assert_eq!(err.reasons, vec![ReasonCode::Eip7702NotAllowed]);
}

#[test]
fn listed_delegate_is_shown_and_cautioned() {
    let allow = [DELEGATE];
    let ctx = DecodeContext {
        chain_id: 1,
        now: 1_796_688_000,
        signer: alloy_primitives::Address::ZERO,
        eip7702_allow_list: &allow,
    };
    let summary = decode_authorization(&ctx, &auth(1, DELEGATE)).unwrap();
    assert_eq!(summary.severity(), Severity::Caution);
    assert!(texts(&summary).contains(&DELEGATE.to_string()));
}

#[test]
fn allow_list_does_not_cover_other_addresses() {
    let allow = [DELEGATE];
    let ctx = DecodeContext {
        chain_id: 1,
        now: 1_796_688_000,
        signer: alloy_primitives::Address::ZERO,
        eip7702_allow_list: &allow,
    };
    let other = address!("00000000000000000000000000000000DeaDBeee");
    assert!(decode_authorization(&ctx, &auth(1, other)).is_err());
}

#[test]
fn zero_delegate_clears_without_allow_list() {
    let summary = decode_authorization(&ctx(1), &auth(1, Address::ZERO)).unwrap();
    assert_eq!(summary.severity(), Severity::Info);
}

#[test]
fn wrong_chain_is_refused_and_any_chain_is_flagged() {
    let allow = [DELEGATE];
    let ctx = DecodeContext {
        chain_id: 1,
        now: 1_796_688_000,
        signer: alloy_primitives::Address::ZERO,
        eip7702_allow_list: &allow,
    };
    assert_eq!(
        decode_authorization(&ctx, &auth(2, DELEGATE))
            .unwrap_err()
            .reasons,
        vec![ReasonCode::ChainIdMismatch]
    );
    let summary = decode_authorization(&ctx, &auth(0, DELEGATE)).unwrap();
    assert!(summary.reasons().contains(&ReasonCode::Eip7702AnyChain));
}

#[test]
fn malformed_tuples_are_refused() {
    for bad in [
        vec![],
        vec![0xc0],
        rlp_list(&[rlp_u(1u64)]),
        rlp_list(&[rlp_u(1u64), rlp_bytes(&[1; 19]), rlp_u(0u64)]),
    ] {
        assert_eq!(
            decode_authorization(&ctx(1), &bad).unwrap_err().reasons,
            vec![ReasonCode::MalformedInput]
        );
    }
}
