//! The app judges an amount from 2^128 up as unlimited at every field width, because no token
//! has a supply that large. The server's rules must draw the same line, or a simulated
//! approval of 2^200 to an unknown spender is red in neither place: the app takes the level
//! from the server's codes, and the server calls the amount exact.

use alloy_primitives::{Address, U256, address};
use vigil_risk::facts::Facts;
use vigil_risk::model::{Action, Effects, Grant, GrantKind, RiskInput, Simulation};
use vigil_risk::reason::ReasonCode;
use vigil_risk::rules::assess;

const TOKEN: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const SPENDER: Address = address!("00000000000000000000000000000000DeaDBeef");
const NOW: u64 = 1_796_688_000;

fn input(action: Action) -> RiskInput {
    RiskInput {
        chain_id: 1,
        now: NOW,
        actions: vec![action],
        simulation: Simulation::Succeeded(Effects::default()),
        origin: None,
        facts: Facts::default(),
    }
}

fn assess_grant(amount: U256, kind: GrantKind) -> Vec<ReasonCode> {
    let grant = Grant {
        token: TOKEN,
        spender: SPENDER,
        amount,
        kind,
    };
    let verdict = assess(&input(Action::Grant(grant)));
    verdict.reasons.iter().map(|r| r.code).collect()
}

#[test]
fn an_allowance_from_two_to_the_128_is_unlimited() {
    for shift in [128usize, 200, 254] {
        let codes = assess_grant(U256::ONE << shift, GrantKind::Allowance);
        assert!(
            codes.contains(&ReasonCode::UnlimitedApproval),
            "2^{shift}: {codes:?}"
        );
    }
}

#[test]
fn a_permit2_amount_from_two_to_the_128_is_unlimited() {
    let codes = assess_grant(U256::ONE << 140, GrantKind::Permit2 { expiry: NOW + 60 });
    assert!(codes.contains(&ReasonCode::UnlimitedApproval), "{codes:?}");
}

// The server and the core draw the line from one function, so the code the server returns and
// the level the core rebuilds from it cannot disagree about the same grant.
#[test]
fn the_server_calls_a_grant_broad_exactly_when_the_core_does() {
    let trillion_usdc = U256::from(10u64).pow(U256::from(18u64));
    let other = address!("00000000000000000000000000000000C0FFEE00");
    let amounts = [
        U256::ZERO,
        U256::from(1_000_000u64),
        trillion_usdc - U256::ONE,
        trillion_usdc,
        (U256::ONE << 96) - U256::ONE,
        U256::ONE << 96,
        U256::ONE << 127,
        U256::ONE << 128,
        U256::MAX,
    ];
    for token in [TOKEN, other] {
        for amount in amounts {
            let grant = Grant {
                token,
                spender: SPENDER,
                amount,
                kind: GrantKind::Allowance,
            };
            let verdict = assess(&input(Action::Grant(grant)));
            let flagged = verdict
                .reasons
                .iter()
                .any(|r| r.code == ReasonCode::UnlimitedApproval);
            assert_eq!(
                flagged,
                vigil_core::grants::is_broad_grant(1, token, amount),
                "{token} {amount}"
            );
        }
    }
}
