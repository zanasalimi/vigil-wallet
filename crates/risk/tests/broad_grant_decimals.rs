//! The server judges a grant by the same line as the core: a trillion whole units of the token,
//! never above 2^96. Decimals come from the server's token facts and can only lower the line;
//! the core's compiled list wins over them, and a token with no facts is judged at 2^96.

use alloy_primitives::{Address, U256, address};
use vigil_core::grants::is_broad_grant_with_decimals;
use vigil_risk::facts::{ContractFacts, Facts, TokenMeta};
use vigil_risk::model::{Action, Effects, Grant, GrantKind, RiskInput, Simulation};
use vigil_risk::reason::ReasonCode;
use vigil_risk::rules::assess;

const LISTED_USDC: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const UNLISTED: Address = address!("00000000000000000000000000000000000071Ce");
const SPENDER: Address = address!("00000000000000000000000000000000DeaDBeef");
const NOW: u64 = 1_796_688_000;

fn ten_to(power: usize) -> U256 {
    U256::from(10).pow(U256::from(power))
}

fn facts_with_decimals(token: Address, decimals: Option<u8>) -> Facts {
    let mut facts = Facts::default();
    facts.insert(
        token,
        ContractFacts {
            token: decimals.map(|decimals| TokenMeta {
                symbol: "TKN".into(),
                decimals,
            }),
            ..ContractFacts::unknown()
        },
    );
    facts
}

fn server_calls_broad(token: Address, amount: U256, kind: GrantKind, facts: Facts) -> bool {
    let grant = Grant {
        token,
        spender: SPENDER,
        amount,
        kind,
    };
    let verdict = assess(&RiskInput {
        chain_id: 1,
        now: NOW,
        actions: vec![Action::Grant(grant)],
        simulation: Simulation::Succeeded(Effects::default()),
        origin: None,
        facts,
    });
    verdict
        .reasons
        .iter()
        .any(|r| r.code == ReasonCode::UnlimitedApproval)
}

fn line(decimals: usize) -> U256 {
    if decimals <= 16 {
        ten_to(decimals + 12)
    } else {
        U256::ONE << 96
    }
}

#[test]
fn the_server_draws_the_line_at_the_decimals_it_knows_for_an_unlisted_token() {
    for decimals in [0u8, 1, 6, 8, 16, 17, 18, 30, 65, 66, 77, 255] {
        let at = line(usize::from(decimals));
        for (amount, broad) in [(at - U256::ONE, false), (at, true), (at + U256::ONE, true)] {
            let facts = facts_with_decimals(UNLISTED, Some(decimals));
            assert_eq!(
                server_calls_broad(UNLISTED, amount, GrantKind::Allowance, facts),
                broad,
                "{decimals} decimals, amount {amount}"
            );
        }
    }
}

#[test]
fn the_server_agrees_with_the_core_across_decimals_and_amounts() {
    let mut amounts = vec![U256::ZERO, U256::ONE, U256::ONE << 128, U256::MAX];
    for decimals in 0..=20usize {
        amounts.extend([line(decimals) - U256::ONE, line(decimals)]);
    }
    for token in [LISTED_USDC, UNLISTED] {
        for decimals in [None, Some(0u8), Some(6), Some(18), Some(255)] {
            for amount in &amounts {
                let facts = facts_with_decimals(token, decimals);
                assert_eq!(
                    server_calls_broad(token, *amount, GrantKind::Allowance, facts),
                    is_broad_grant_with_decimals(1, token, *amount, decimals),
                    "{token} {decimals:?} {amount}"
                );
            }
        }
    }
}

#[test]
fn a_server_that_lies_about_a_listed_tokens_decimals_cannot_move_its_line() {
    let usdc_line = ten_to(18);
    for claimed in [0u8, 18, 255] {
        let below = server_calls_broad(
            LISTED_USDC,
            usdc_line - U256::ONE,
            GrantKind::Allowance,
            facts_with_decimals(LISTED_USDC, Some(claimed)),
        );
        let at = server_calls_broad(
            LISTED_USDC,
            usdc_line,
            GrantKind::Allowance,
            facts_with_decimals(LISTED_USDC, Some(claimed)),
        );
        assert!(!below && at, "claimed {claimed} decimals: {below} {at}");
    }
}

#[test]
fn a_token_with_no_facts_or_no_decimals_is_judged_at_two_to_the_96() {
    let cap = U256::ONE << 96;
    for facts in [Facts::default(), facts_with_decimals(UNLISTED, None)] {
        assert!(!server_calls_broad(
            UNLISTED,
            cap - U256::ONE,
            GrantKind::Allowance,
            facts.clone()
        ));
        assert!(server_calls_broad(
            UNLISTED,
            cap,
            GrantKind::Allowance,
            facts
        ));
    }
}

#[test]
fn a_permit2_grant_is_judged_by_the_same_line_as_an_allowance() {
    let permit2 = GrantKind::Permit2 { expiry: NOW + 60 };
    let facts = facts_with_decimals(UNLISTED, Some(6));
    assert!(!server_calls_broad(
        UNLISTED,
        ten_to(18) - U256::ONE,
        permit2,
        facts.clone()
    ));
    assert!(server_calls_broad(UNLISTED, ten_to(18), permit2, facts));
}
