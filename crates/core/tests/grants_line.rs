#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! The broad-grant line: a trillion whole units of the token, never above 2^96. A token the core
//! lists is judged by its own decimals; any other by the decimals a caller reports, or by 2^96
//! when it reports none. Reported decimals can only lower the line.

use alloy_primitives::{Address, U256, address};
use vigil_core::grants::{is_broad_grant, is_broad_grant_with_decimals};

const USDC: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const WBTC: Address = address!("2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599");
const DAI: Address = address!("6B175474E89094C44Da98b954EedeAC495271d0F");
const UNLISTED: Address = address!("00000000000000000000000000000000DeaDBeef");
const CHAIN: u64 = 1;

fn ten_to(power: usize) -> U256 {
    U256::from(10).pow(U256::from(power))
}

fn two_to_96() -> U256 {
    U256::ONE << 96
}

/// The line written out by hand: 10^(decimals + 12) up to 16 decimals, 2^96 beyond, because
/// 10^28 is below 2^96 and 10^29 is above it.
fn expected_line(decimals: usize) -> U256 {
    if decimals <= 16 {
        ten_to(decimals + 12)
    } else {
        two_to_96()
    }
}

fn is_broad_at(token: Address, amount: U256, decimals: Option<u8>) -> bool {
    is_broad_grant_with_decimals(CHAIN, token, amount, decimals)
}

#[test]
fn the_line_of_an_unlisted_token_is_exact_for_every_possible_decimals() {
    for decimals in 0..=u8::MAX {
        let line = expected_line(usize::from(decimals));
        assert!(
            !is_broad_at(UNLISTED, line - U256::ONE, Some(decimals)),
            "{decimals}: one below the line"
        );
        assert!(
            is_broad_at(UNLISTED, line, Some(decimals)),
            "{decimals}: exactly the line"
        );
        assert!(
            is_broad_at(UNLISTED, line + U256::ONE, Some(decimals)),
            "{decimals}: one above the line"
        );
    }
}

#[test]
fn zero_decimals_put_the_line_at_a_trillion_base_units() {
    assert!(!is_broad_at(UNLISTED, ten_to(12) - U256::ONE, Some(0)));
    assert!(is_broad_at(UNLISTED, ten_to(12), Some(0)));
}

#[test]
fn decimals_whose_trillion_units_overflow_u256_fall_back_to_the_cap() {
    // 10^77 still fits in 256 bits, 10^78 does not; both are far above 2^96.
    for decimals in [65u8, 66, 77, 78, 100, 255] {
        assert!(!is_broad_at(
            UNLISTED,
            two_to_96() - U256::ONE,
            Some(decimals)
        ));
        assert!(is_broad_at(UNLISTED, two_to_96(), Some(decimals)));
    }
}

#[test]
fn the_cap_takes_over_exactly_where_a_trillion_units_pass_two_to_the_96() {
    assert!(ten_to(28) < two_to_96() && two_to_96() < ten_to(29));
    assert!(!is_broad_at(UNLISTED, ten_to(28) - U256::ONE, Some(16)));
    assert!(is_broad_at(UNLISTED, ten_to(28), Some(16)));
    assert!(!is_broad_at(UNLISTED, ten_to(28), Some(17)));
    assert!(is_broad_at(UNLISTED, two_to_96(), Some(17)));
}

#[test]
fn unknown_decimals_use_the_cap_whatever_the_amount_in_between() {
    assert!(!is_broad_at(UNLISTED, ten_to(18), None));
    assert!(!is_broad_at(UNLISTED, ten_to(28), None));
    assert!(!is_broad_at(UNLISTED, two_to_96() - U256::ONE, None));
    assert!(is_broad_at(UNLISTED, two_to_96(), None));
    assert!(!is_broad_grant(CHAIN, UNLISTED, two_to_96() - U256::ONE));
}

#[test]
fn zero_is_never_broad_and_two_to_the_128_always_is() {
    for decimals in [None, Some(0), Some(6), Some(18), Some(255)] {
        assert!(!is_broad_at(UNLISTED, U256::ZERO, decimals));
        assert!(!is_broad_at(USDC, U256::ZERO, decimals));
        assert!(is_broad_at(UNLISTED, U256::ONE << 128, decimals));
        assert!(is_broad_at(UNLISTED, U256::MAX, decimals));
        assert!(is_broad_at(USDC, U256::MAX, decimals));
    }
}

#[test]
fn the_list_wins_whatever_the_caller_reports_for_a_listed_token() {
    let cases = [(USDC, ten_to(18)), (WBTC, ten_to(20)), (DAI, two_to_96())];
    for (token, line) in cases {
        for reported in [None, Some(0), Some(6), Some(8), Some(18), Some(255)] {
            assert!(
                !is_broad_at(token, line - U256::ONE, reported),
                "{token} reported {reported:?}: one below"
            );
            assert!(
                is_broad_at(token, line, reported),
                "{token} reported {reported:?}: at the line"
            );
        }
    }
}

#[test]
fn decimals_larger_than_the_lists_cannot_raise_the_line_of_a_listed_token() {
    let usdc_line = ten_to(18);
    assert!(is_broad_at(USDC, usdc_line, Some(18)));
    assert!(is_broad_at(USDC, usdc_line, Some(255)));
    assert!(is_broad_at(WBTC, ten_to(20), Some(18)));
}

#[test]
fn decimals_smaller_than_the_lists_cannot_lower_the_line_of_a_listed_token() {
    assert!(!is_broad_at(USDC, ten_to(12), Some(0)));
    assert!(!is_broad_at(DAI, ten_to(12), Some(0)));
    assert!(!is_broad_at(DAI, ten_to(18), Some(6)));
}

#[test]
fn a_token_listed_on_another_chain_is_judged_as_unlisted() {
    assert!(!is_broad_grant_with_decimals(8_453, USDC, ten_to(18), None));
    assert!(is_broad_grant_with_decimals(
        8_453,
        USDC,
        ten_to(18),
        Some(6)
    ));
}
