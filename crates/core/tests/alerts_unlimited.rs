//! A new unlimited ERC-20 approval, found by comparing one persona's approval scans on the phone.

use alloy_primitives::{Address, U256, address};
use vigil_core::alerts::{
    AlertKind, AlertRole, Allowance, FlagFacts, FlagSeverity, new_unlimited_approvals,
};

const CHAIN: u64 = 1;
const SPENDER: Address = address!("1111111111111111111111111111111111111111");
const OTHER_SPENDER: Address = address!("3333333333333333333333333333333333333333");
const TOKEN: Address = address!("2222222222222222222222222222222222222222");

fn grant(spender: Address, amount: U256, block_number: u64) -> Allowance {
    Allowance {
        chain_id: CHAIN,
        token: TOKEN,
        spender,
        amount,
        block_number,
    }
}

#[test]
fn a_new_grant_of_max_raises_one_caution_alert_keyed_by_spender_and_token() {
    let drafts = new_unlimited_approvals(Some(&[][..]), &[grant(SPENDER, U256::MAX, 21_000_000)]);
    assert_eq!(drafts.len(), 1);
    let draft = &drafts[0];
    assert_eq!(draft.kind, AlertKind::UnlimitedApproval);
    assert_eq!(draft.kind.wire_name(), "unlimited_approval");
    assert_eq!(draft.level, FlagSeverity::Caution);
    assert_eq!(draft.role, AlertRole::Spender);
    assert_eq!(draft.chain_id, CHAIN);
    assert_eq!(draft.address, SPENDER);
    assert_eq!(draft.token, Some(TOKEN));
    assert_eq!(draft.block_number, 21_000_000);
    assert_eq!(draft.facts, FlagFacts::Unspecified);
    assert_eq!(
        draft.key,
        "unlimited_approval|1|0x1111111111111111111111111111111111111111|\
         0x2222222222222222222222222222222222222222"
    );
}

#[test]
fn a_grant_of_half_the_range_counts_as_unlimited() {
    let drafts = new_unlimited_approvals(Some(&[][..]), &[grant(SPENDER, U256::ONE << 255, 1)]);
    assert_eq!(drafts.len(), 1);
}

#[test]
fn a_limited_grant_or_a_revoke_raises_nothing() {
    let current = [
        grant(SPENDER, U256::from(500_000_000_u64), 2),
        grant(OTHER_SPENDER, U256::ZERO, 2),
    ];
    let previous = [grant(OTHER_SPENDER, U256::MAX, 1)];
    assert!(new_unlimited_approvals(Some(&previous[..]), &current).is_empty());
}

#[test]
fn a_grant_that_was_already_unlimited_raises_nothing_again() {
    let previous = [grant(SPENDER, U256::MAX, 1)];
    let current = [grant(SPENDER, U256::MAX, 5)];
    assert!(new_unlimited_approvals(Some(&previous[..]), &current).is_empty());
}

#[test]
fn a_grant_raised_from_a_limit_or_given_again_after_a_revoke_is_new() {
    for before in [U256::from(500_u64), U256::ZERO] {
        let previous = [grant(SPENDER, before, 1)];
        let current = [grant(SPENDER, U256::MAX, 5)];
        assert_eq!(
            new_unlimited_approvals(Some(&previous[..]), &current).len(),
            1
        );
    }
}

#[test]
fn the_first_scan_of_a_wallet_reports_nothing_as_new() {
    assert!(new_unlimited_approvals(None, &[grant(SPENDER, U256::MAX, 1)]).is_empty());
}

#[test]
fn one_spender_and_token_raises_one_alert_and_another_chain_is_another_grant() {
    let mut elsewhere = grant(SPENDER, U256::MAX, 3);
    elsewhere.chain_id = 8_453;
    let previous = [elsewhere.clone()];
    let current = [
        grant(SPENDER, U256::MAX, 3),
        grant(SPENDER, U256::MAX, 4),
        grant(OTHER_SPENDER, U256::MAX, 4),
        elsewhere,
    ];
    let drafts = new_unlimited_approvals(Some(&previous[..]), &current);
    let spenders: Vec<Address> = drafts.iter().map(|draft| draft.address).collect();
    assert_eq!(spenders, vec![SPENDER, OTHER_SPENDER]);
    // The newest block of a repeated grant is the one reported.
    assert_eq!(drafts[0].block_number, 4);
}
