#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! Narrowing an approval covers every grant the wallet calls broad, and the amount it is
//! narrowed to must itself fall below the same line. The line is the core's own.

mod common;

use alloy_primitives::{Address, U256, address};
use common::*;
use vigil_core::approvals::{limit_approval, limit_approval_with_decimals};
use vigil_core::decode::{Call, ReasonCode, decode_calldata, selectors, transaction_fields};

const SPENDER: Address = address!("00000000000000000000000000000000000b0b00");
const UNLISTED: Address = address!("00000000000000000000000000000000DeaDBeef");

fn approve_of(token: Address, amount: U256) -> Vec<u8> {
    let data = call(selectors::APPROVE, &[word_addr(SPENDER), word_u(amount)]);
    eip1559_tx(1, Some(token), 0u64, &data, 60_000, 3_000_000_000u64)
}

fn two_to_96() -> U256 {
    U256::ONE << 96
}

fn trillion_usdc() -> U256 {
    U256::from(10u8).pow(U256::from(18u8))
}

fn narrowed_amount(tx: &[u8]) -> U256 {
    let fields = transaction_fields(tx).unwrap();
    match decode_calldata(&fields.data) {
        Call::Approve { value, .. } => value,
        other => panic!("not an approve: {other:?}"),
    }
}

#[test]
fn a_grant_of_an_unlisted_token_is_narrowed_from_two_to_the_96() {
    let five = U256::from(5u8);
    assert!(limit_approval(&approve_of(UNLISTED, two_to_96() - U256::ONE), five).is_err());
    for amount in [
        two_to_96(),
        U256::ONE << 127,
        (U256::ONE << 128) - U256::ONE,
    ] {
        let narrowed = limit_approval(&approve_of(UNLISTED, amount), five).unwrap();
        assert_eq!(narrowed_amount(&narrowed), five, "{amount}");
    }
}

#[test]
fn a_listed_token_is_narrowed_from_its_own_line_not_the_cap() {
    let five = U256::from(5u8);
    assert!(limit_approval(&approve_of(USDC, trillion_usdc() - U256::ONE), five).is_err());
    for amount in [trillion_usdc(), two_to_96() - U256::ONE, U256::MAX] {
        assert!(
            limit_approval(&approve_of(USDC, amount), five).is_ok(),
            "{amount}"
        );
    }
}

#[test]
fn the_new_amount_is_refused_at_the_line_and_accepted_one_below_it() {
    let tx = approve_of(USDC, U256::MAX);
    assert!(limit_approval(&tx, trillion_usdc()).is_err());
    let narrowed = limit_approval(&tx, trillion_usdc() - U256::ONE).unwrap();
    assert_eq!(narrowed_amount(&narrowed), trillion_usdc() - U256::ONE);

    let tx = approve_of(UNLISTED, U256::MAX);
    assert!(limit_approval(&tx, two_to_96()).is_err());
    assert!(limit_approval(&tx, two_to_96() - U256::ONE).is_ok());
}

#[test]
fn a_new_amount_between_the_line_and_unlimited_is_refused() {
    let tx = approve_of(USDC, U256::MAX);
    for amount in [U256::ONE << 127, U256::ONE << 128, U256::MAX - U256::ONE] {
        let err = limit_approval(&tx, amount).unwrap_err();
        assert_eq!(err.reasons, vec![ReasonCode::MalformedInput], "{amount}");
    }
}

#[test]
fn an_approve_to_the_zero_address_is_not_narrowed() {
    let data = call(
        selectors::APPROVE,
        &[word_addr(Address::ZERO), word_u(U256::MAX)],
    );
    let tx = eip1559_tx(1, Some(USDC), 0u64, &data, 60_000, 3_000_000_000u64);
    assert!(limit_approval(&tx, U256::from(5u8)).is_err());
}

#[test]
fn the_same_amount_is_judged_per_chain() {
    let base_tx = |amount| {
        let data = call(selectors::APPROVE, &[word_addr(SPENDER), word_u(amount)]);
        eip1559_tx(8_453, Some(USDC), 0u64, &data, 60_000, 3_000_000_000u64)
    };
    // USDC is listed on mainnet only, so on another chain a trillion units is below 2^96.
    assert!(limit_approval(&base_tx(trillion_usdc()), U256::from(5u8)).is_err());
    assert!(limit_approval(&base_tx(two_to_96()), U256::from(5u8)).is_ok());
}

// The server flags a trillion whole units of an unlisted six-decimal token as broad, and the
// wallet then offers to narrow it; the narrowing has to accept what was flagged.
#[test]
fn a_grant_the_server_calls_broad_through_known_decimals_is_narrowed() {
    use vigil_core::grants::is_broad_grant_with_decimals;
    let amount = trillion_usdc();
    assert!(is_broad_grant_with_decimals(1, UNLISTED, amount, Some(6)));
    assert!(limit_approval(&approve_of(UNLISTED, amount), U256::from(5u8)).is_err());
    assert!(
        limit_approval_with_decimals(&approve_of(UNLISTED, amount), U256::from(5u8), Some(6))
            .is_ok()
    );
}

#[test]
fn a_new_amount_at_the_line_set_by_known_decimals_is_refused() {
    let tx = approve_of(UNLISTED, U256::MAX);
    let line = trillion_usdc();
    assert!(limit_approval_with_decimals(&tx, line, Some(6)).is_err());
    assert!(limit_approval_with_decimals(&tx, line - U256::ONE, Some(6)).is_ok());
}
