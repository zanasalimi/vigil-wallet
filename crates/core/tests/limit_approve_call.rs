#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! The call that sets a new, bounded allowance. It must be exactly `approve(spender, amount)`,
//! decode as one, and refuse every amount that is not a real limit.

mod common;

use alloy_primitives::{Address, U256, address, hex};
use common::*;
use vigil_core::approvals::limit_approve_call;
use vigil_core::decode::{Call, ReasonCode, decode_call, decode_calldata};

const SPENDER: Address = address!("00000000000000000000000000000000000b0b00");
const UNLISTED: Address = address!("00000000000000000000000000000000DeaDBeef");

#[test]
fn encodes_a_known_vector() {
    let call = limit_approve_call(1, USDC, SPENDER, U256::from(1_000_000u64), None).unwrap();
    assert_eq!(call.to, USDC);
    assert_eq!(
        hex::encode(&call.data),
        concat!(
            "095ea7b3",
            "00000000000000000000000000000000000000000000000000000000000b0b00",
            "00000000000000000000000000000000000000000000000000000000000f4240",
        )
    );
}

#[test]
fn decodes_as_an_approve_and_summarises_the_amount() {
    let call = limit_approve_call(1, USDC, SPENDER, U256::from(5_000_000u64), None).unwrap();
    assert_eq!(
        decode_calldata(&call.data),
        Call::Approve {
            spender: SPENDER,
            value: U256::from(5_000_000u64)
        }
    );
    let summary = decode_call(&ctx(1), call.to, U256::ZERO, &call.data);
    let text = summary
        .items
        .iter()
        .map(|item| item.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(text.contains("to spend 5000000 base units"), "{text}");
    assert!(summary.items.iter().all(|item| item.reason.is_none()));
}

#[test]
fn the_zero_spender_is_refused() {
    let refused = limit_approve_call(1, USDC, Address::ZERO, U256::ONE, None).unwrap_err();
    assert_eq!(refused.reasons, vec![ReasonCode::MalformedInput]);
}

#[test]
fn zero_is_a_revoke_and_is_refused() {
    assert!(limit_approve_call(1, USDC, SPENDER, U256::ZERO, None).is_err());
}

#[test]
fn an_amount_at_the_broad_line_is_refused_and_one_below_is_not() {
    let line = U256::from(10u8).pow(U256::from(18u8));
    assert!(limit_approve_call(1, USDC, SPENDER, line, None).is_err());
    assert!(limit_approve_call(1, USDC, SPENDER, line - U256::ONE, None).is_ok());
    assert!(limit_approve_call(1, USDC, SPENDER, U256::MAX, None).is_err());
}

#[test]
fn known_decimals_lower_the_line_for_an_unlisted_token() {
    let line = U256::from(10u8).pow(U256::from(18u8));
    assert!(limit_approve_call(1, UNLISTED, SPENDER, line, None).is_ok());
    assert!(limit_approve_call(1, UNLISTED, SPENDER, line, Some(6)).is_err());
}
