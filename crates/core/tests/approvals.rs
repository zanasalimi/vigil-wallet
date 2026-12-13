#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! The only code that builds a revoke or narrows an approval.

mod common;

use alloy_primitives::{Address, U256, address};
use common::*;
use vigil_core::approvals::{
    PERMIT2_MAX_JUMP, PERMIT2_MIN_JUMP, PERMIT2_NONCE_JUMP, RevokeTarget, limit_approval,
    permit2_invalidate_call, revoke_call,
};
use vigil_core::decode::{Call, ReasonCode, decode_calldata, selectors};

const SPENDER: Address = address!("00000000000000000000000000000000000b0b00");

fn word(v: &[u8]) -> Vec<u8> {
    let mut out = vec![0; 32 - v.len()];
    out.extend_from_slice(v);
    out
}

#[test]
fn an_erc20_revoke_is_approve_of_zero() {
    let call = revoke_call(&RevokeTarget::Erc20 {
        token: USDC,
        spender: SPENDER,
    })
    .unwrap();
    assert_eq!(call.to, USDC);
    let expected = [
        selectors::APPROVE.to_vec(),
        word(SPENDER.as_slice()),
        word(&[]),
    ]
    .concat();
    assert_eq!(call.data, expected);
}

#[test]
fn an_erc721_token_revoke_approves_the_zero_address_for_that_token() {
    let call = revoke_call(&RevokeTarget::Erc721Token {
        token: WETH,
        token_id: U256::from(77u8),
    })
    .unwrap();
    assert_eq!(call.to, WETH);
    assert_eq!(
        decode_calldata(&call.data),
        Call::Approve {
            spender: Address::ZERO,
            value: U256::from(77u8)
        }
    );
    assert_eq!(call.data.len(), 68);
}

#[test]
fn an_operator_revoke_is_set_approval_for_all_false() {
    let call = revoke_call(&RevokeTarget::OperatorAll {
        token: WETH,
        operator: SPENDER,
    })
    .unwrap();
    assert_eq!(
        decode_calldata(&call.data),
        Call::SetApprovalForAll {
            operator: SPENDER,
            approved: false
        }
    );
}

#[test]
fn a_permit2_revoke_sets_amount_and_expiration_to_zero() {
    let call = revoke_call(&RevokeTarget::Permit2 {
        permit2: PERMIT2,
        token: USDC,
        spender: SPENDER,
    })
    .unwrap();
    assert_eq!(call.to, PERMIT2);
    assert_eq!(
        decode_calldata(&call.data),
        Call::Permit2Approve {
            token: USDC,
            spender: SPENDER,
            amount: U256::ZERO,
            expiration: 0
        }
    );
    assert_eq!(call.data.len(), 4 + 4 * 32);
}

#[test]
fn a_permit2_revoke_to_any_other_contract_is_refused() {
    let err = revoke_call(&RevokeTarget::Permit2 {
        permit2: VITALIK,
        token: USDC,
        spender: SPENDER,
    })
    .unwrap_err();
    assert_eq!(err.reasons, vec![ReasonCode::MalformedInput]);
}

// A revoke zeroes the allowance but not the signatures the owner already made: anyone who holds
// a signed PermitSingle can still submit it and set the allowance again, until the permit's
// nonce is used or invalidated. Permit2 lets the owner jump the nonce forward in one call.
fn new_nonce(call: &vigil_core::approvals::RevokeCall) -> u64 {
    // invalidateNonces(address token, address spender, uint48 newNonce)
    assert_eq!(&call.data[..4], &[0x65, 0xd9, 0x72, 0x3c]);
    assert_eq!(call.data.len(), 4 + 3 * 32);
    assert_eq!(&call.data[4..4 + 12], &[0u8; 12]);
    assert_eq!(&call.data[4 + 32 + 12..4 + 64], SPENDER.as_slice());
    assert_eq!(&call.data[4 + 64..4 + 64 + 26], &[0u8; 26]);
    let mut tail = [0u8; 8];
    tail[2..].copy_from_slice(&call.data[4 + 64 + 26..]);
    u64::from_be_bytes(tail)
}

#[test]
fn a_permit2_nonce_invalidation_jumps_past_the_current_nonce() {
    let current = 41u64;
    let call = permit2_invalidate_call(PERMIT2, USDC, SPENDER, U256::from(current)).unwrap();
    assert_eq!(call.to, PERMIT2);
    assert_eq!(&call.data[4 + 12..4 + 32], USDC.as_slice());
    let jump = new_nonce(&call) - current;
    assert!(
        (PERMIT2_MIN_JUMP..=PERMIT2_MAX_JUMP).contains(&jump),
        "{jump}"
    );
}

#[test]
fn the_nonce_a_permit_is_left_at_cannot_be_predicted() {
    // A fixed landing nonce, such as the largest jump Permit2 allows, is one a phisher can sign
    // a dormant permit for ahead of time, and the invalidation would then make it valid.
    let landed: std::collections::HashSet<u64> = (0..64)
        .map(|_| new_nonce(&permit2_invalidate_call(PERMIT2, USDC, SPENDER, U256::ZERO).unwrap()))
        .collect();
    assert!(landed.len() > 32, "{} distinct of 64", landed.len());
    assert!(!landed.contains(&1));
    assert!(!landed.contains(&PERMIT2_NONCE_JUMP));
}

#[test]
fn the_jump_never_exceeds_what_permit2_allows() {
    // Permit2 refuses a jump over 65 535.
    assert_eq!(PERMIT2_NONCE_JUMP, u64::from(u16::MAX));
    const { assert!(PERMIT2_MAX_JUMP < PERMIT2_NONCE_JUMP) };
}

#[test]
fn a_nonce_invalidation_to_any_other_contract_is_refused() {
    let err = permit2_invalidate_call(VITALIK, USDC, SPENDER, U256::ZERO).unwrap_err();
    assert_eq!(err.reasons, vec![ReasonCode::MalformedInput]);
}

#[test]
fn a_nonce_near_the_48_bit_limit_jumps_only_as_far_as_it_fits() {
    let top = (U256::from(1u8) << 48) - U256::from(1u8);
    assert!(permit2_invalidate_call(PERMIT2, USDC, SPENDER, top).is_err());
    assert!(permit2_invalidate_call(PERMIT2, USDC, SPENDER, U256::MAX).is_err());
    let near = top - U256::from(5u8);
    for _ in 0..16 {
        let call = permit2_invalidate_call(PERMIT2, USDC, SPENDER, near).unwrap();
        let landed = new_nonce(&call);
        assert!(landed > u64::try_from(near).unwrap());
        assert!(landed <= u64::try_from(top).unwrap());
    }
}

fn approve_tx(amount: U256, value: u64, extra: bool) -> Vec<u8> {
    let mut data = call(selectors::APPROVE, &[word_addr(SPENDER), word_u(amount)]);
    if extra {
        data.push(0);
    }
    eip1559_tx(1, Some(USDC), value, &data, 60_000, 3_000_000_000u64)
}

#[test]
fn an_unlimited_approve_is_narrowed_in_place() {
    let tx = approve_tx(U256::MAX, 0, false);
    let limited = limit_approval(&tx, U256::from(5_000_000u64)).unwrap();
    assert_eq!(limited.len(), tx.len());
    let fields = vigil_core::decode::transaction_fields(&limited).unwrap();
    assert_eq!(
        decode_calldata(&fields.data),
        Call::Approve {
            spender: SPENDER,
            value: U256::from(5_000_000u64)
        }
    );
    // Everything but the amount is byte for byte what the app asked for.
    let differing = tx.iter().zip(&limited).filter(|(a, b)| a != b).count();
    assert!(differing <= 32);
    assert_eq!(&tx[..tx.len() - 32 - 4], &limited[..limited.len() - 32 - 4]);
}

#[test]
fn only_an_exact_unlimited_approve_with_no_value_is_narrowed() {
    let five = U256::from(5u8);
    let refused = [
        approve_tx(U256::from(1000u64), 0, false),
        approve_tx(U256::MAX, 1, false),
        approve_tx(U256::MAX, 0, true),
        vec![0x02, 0xc0],
        vec![],
    ];
    for tx in refused {
        let err = limit_approval(&tx, five).unwrap_err();
        assert_eq!(err.reasons, vec![ReasonCode::MalformedInput]);
    }
}

#[test]
fn the_new_amount_cannot_itself_be_unlimited() {
    let tx = approve_tx(U256::MAX, 0, false);
    assert!(limit_approval(&tx, U256::MAX).is_err());
    assert!(limit_approval(&tx, U256::from(1u8) << 255usize).is_err());
}

// The wallet shows a grant as unlimited from the broad-grant line, not only from 2^128, so
// the offer to limit it covers the same grants.
#[test]
fn a_broad_approve_under_two_to_the_128_is_narrowed_too() {
    let trillion_usdc = U256::from(10u8).pow(U256::from(18u8));
    let tx = approve_tx(trillion_usdc, 0, false);
    assert!(limit_approval(&tx, U256::from(5_000_000u64)).is_ok());
    assert!(limit_approval(&tx, trillion_usdc).is_err());
    let below = approve_tx(trillion_usdc - U256::ONE, 0, false);
    assert!(limit_approval(&below, U256::from(5_000_000u64)).is_err());
}

#[test]
fn a_transfer_is_never_rewritten() {
    let data = transfer_data(SPENDER, 5);
    let tx = eip1559_tx(1, Some(USDC), 0u64, &data, 60_000, 3_000_000_000u64);
    assert!(limit_approval(&tx, U256::from(1u8)).is_err());
}
