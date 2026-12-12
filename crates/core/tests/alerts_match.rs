//! Matching flags against one persona's exposure: who gets an alert, at which level, and how
//! repeats merge.

use alloy_primitives::{Address, B256, U256, address};
use vigil_core::alerts::{
    AlertDraft, AlertKind, AlertRole, ChainAddress, Flag, FlagFacts, FlagKind, FlagSeverity,
    OwnCancel, VaultChange, WatchView, WatchedVault, match_flags,
};

const CHAIN: u64 = 84_532;
const SPENDER: Address = address!("1111111111111111111111111111111111111111");
const TOKEN: Address = address!("2222222222222222222222222222222222222222");
const SAFE: Address = address!("3333333333333333333333333333333333333333");
const DELAY: Address = address!("4444444444444444444444444444444444444444");
const STRANGER: Address = address!("9999999999999999999999999999999999999999");

fn view() -> WatchView {
    WatchView {
        spenders: vec![ChainAddress {
            chain_id: CHAIN,
            address: SPENDER,
        }],
        tokens: vec![ChainAddress {
            chain_id: CHAIN,
            address: TOKEN,
        }],
        vaults: vec![WatchedVault {
            chain_id: CHAIN,
            safe: SAFE,
            delay: DELAY,
        }],
    }
}

fn flag(
    id: u64,
    address: Address,
    kind: FlagKind,
    severity: FlagSeverity,
    facts: FlagFacts,
) -> Flag {
    Flag {
        id,
        chain_id: CHAIN,
        address,
        kind,
        severity,
        block_number: 1_000 + id,
        published_at: "2026-12-08T10:00:00Z".into(),
        facts,
    }
}

fn hacked(id: u64, address: Address) -> Flag {
    flag(
        id,
        address,
        FlagKind::HackedList,
        FlagSeverity::Red,
        FlagFacts::HackedList {
            reference: "x".into(),
        },
    )
}

fn config(id: u64, change: VaultChange, value: Option<&str>) -> Flag {
    flag(
        id,
        SAFE,
        FlagKind::VaultConfigChange,
        FlagSeverity::Red,
        FlagFacts::VaultConfigChange {
            delay_module: DELAY,
            change,
            value: value.map(str::to_owned),
        },
    )
}

fn queued(id: u64, nonce: u64) -> Flag {
    flag(
        id,
        SAFE,
        FlagKind::VaultTxQueued,
        FlagSeverity::Red,
        FlagFacts::VaultTxQueued {
            delay_module: DELAY,
            queue_nonce: U256::from(nonce),
            queued_at: 1,
            tx_hash: B256::ZERO,
            to: STRANGER,
            value: U256::from(1),
            operation: 0,
        },
    )
}

fn one(flags: &[Flag]) -> AlertDraft {
    let mut drafts = match_flags(flags, &view(), &[]);
    assert_eq!(drafts.len(), 1, "{drafts:?}");
    drafts.remove(0)
}

#[test]
fn a_hacked_spender_is_red_and_names_the_role() {
    let draft = one(&[hacked(1, SPENDER)]);
    assert_eq!(draft.kind, AlertKind::ContractHacked);
    assert_eq!(draft.level, FlagSeverity::Red);
    assert_eq!(draft.role, AlertRole::Spender);
    assert_eq!(draft.nonce, None);
    assert_eq!(
        draft.key,
        format!("contract_hacked|{CHAIN}|0x1111111111111111111111111111111111111111|")
    );
    assert_eq!(
        (draft.flag_id, draft.block_number, draft.count),
        (1, 1_001, 1)
    );
}

#[test]
fn a_hacked_held_token_matches_as_a_token() {
    assert_eq!(one(&[hacked(1, TOKEN)]).role, AlertRole::Token);
}

#[test]
fn a_burst_is_a_hack_like_a_list_entry() {
    let burst = flag(
        1,
        SPENDER,
        FlagKind::TransferBurst,
        FlagSeverity::Red,
        FlagFacts::TransferBurst {
            victims: 31,
            window_seconds: 240,
            recipients: 2,
        },
    );
    let draft = one(&[burst]);
    assert_eq!(draft.kind, AlertKind::ContractHacked);
    assert_eq!(
        draft.facts,
        FlagFacts::TransferBurst {
            victims: 31,
            window_seconds: 240,
            recipients: 2
        }
    );
}

#[test]
fn a_flag_for_a_stranger_or_another_chain_makes_no_alert() {
    let mut elsewhere = hacked(2, SPENDER);
    elsewhere.chain_id = 1;
    assert!(match_flags(&[hacked(1, STRANGER), elsewhere], &view(), &[]).is_empty());
}

#[test]
fn a_flag_for_a_vault_this_persona_does_not_own_makes_no_alert() {
    let other = flag(
        1,
        STRANGER,
        FlagKind::VaultTxQueued,
        FlagSeverity::Red,
        FlagFacts::Unspecified,
    );
    assert!(match_flags(&[other], &view(), &[]).is_empty());
    assert!(match_flags(&[queued(1, 7)], &WatchView::default(), &[]).is_empty());
}

#[test]
fn an_upgrade_and_an_owner_change_are_cautions() {
    let upgrade = flag(
        1,
        SPENDER,
        FlagKind::ProxyUpgrade,
        FlagSeverity::Caution,
        FlagFacts::Unspecified,
    );
    let owner = flag(
        2,
        TOKEN,
        FlagKind::OwnershipChange,
        FlagSeverity::Caution,
        FlagFacts::Unspecified,
    );
    let drafts = match_flags(&[upgrade, owner], &view(), &[]);
    assert_eq!(
        drafts.iter().map(|d| (d.kind, d.level)).collect::<Vec<_>>(),
        vec![
            (AlertKind::ContractUpgraded, FlagSeverity::Caution),
            (AlertKind::ContractOwnerChanged, FlagSeverity::Caution)
        ]
    );
}

#[test]
fn a_server_that_marks_a_caution_kind_red_raises_it() {
    let upgrade = flag(
        1,
        SPENDER,
        FlagKind::ProxyUpgrade,
        FlagSeverity::Red,
        FlagFacts::Unspecified,
    );
    assert_eq!(one(&[upgrade]).level, FlagSeverity::Red);
}

#[test]
fn a_repeat_merges_and_keeps_the_newest_flag() {
    let draft = one(&[hacked(1, SPENDER), hacked(5, SPENDER), hacked(9, SPENDER)]);
    assert_eq!(
        (draft.count, draft.flag_id, draft.block_number),
        (3, 9, 1_009)
    );
}

#[test]
fn a_caution_that_comes_back_red_upgrades_in_place() {
    let caution = flag(
        1,
        SPENDER,
        FlagKind::ProxyUpgrade,
        FlagSeverity::Caution,
        FlagFacts::Unspecified,
    );
    let red = flag(
        2,
        SPENDER,
        FlagKind::ProxyUpgrade,
        FlagSeverity::Red,
        FlagFacts::Unspecified,
    );
    let other = hacked(3, TOKEN);
    let drafts = match_flags(&[caution, other, red], &view(), &[]);
    assert_eq!(drafts.len(), 2);
    assert_eq!(drafts[0].kind, AlertKind::ContractUpgraded);
    assert_eq!(drafts[0].level, FlagSeverity::Red);
    assert_eq!(drafts[0].count, 2);
}

#[test]
fn a_red_never_falls_back_to_caution_on_a_later_repeat() {
    let red = flag(
        1,
        SPENDER,
        FlagKind::ProxyUpgrade,
        FlagSeverity::Red,
        FlagFacts::Unspecified,
    );
    let caution = flag(
        2,
        SPENDER,
        FlagKind::ProxyUpgrade,
        FlagSeverity::Caution,
        FlagFacts::Unspecified,
    );
    assert_eq!(one(&[red, caution]).level, FlagSeverity::Red);
}

#[test]
fn each_queued_withdrawal_is_its_own_red_alert() {
    let drafts = match_flags(&[queued(1, 7), queued(2, 8), queued(3, 7)], &view(), &[]);
    assert_eq!(drafts.len(), 2);
    assert!(
        drafts
            .iter()
            .all(|d| d.kind == AlertKind::VaultWithdrawalQueued
                && d.level == FlagSeverity::Red
                && d.role == AlertRole::Vault)
    );
    assert_eq!(drafts[0].nonce.as_deref(), Some("7"));
    assert_eq!(drafts[0].count, 2);
    assert_eq!(drafts[1].nonce.as_deref(), Some("8"));
}

#[test]
fn a_queued_flag_without_facts_is_keyed_by_its_id() {
    let bare = flag(
        42,
        SAFE,
        FlagKind::VaultTxQueued,
        FlagSeverity::Red,
        FlagFacts::Unspecified,
    );
    assert_eq!(one(&[bare]).nonce.as_deref(), Some("42"));
}

#[test]
fn a_vault_setting_change_is_red_and_keyed_by_the_change() {
    for change in [
        VaultChange::DelayCooldownSet,
        VaultChange::SafeOwnerAdded,
        VaultChange::SafeModuleEnabled,
        VaultChange::DelayOwnerChanged,
    ] {
        let draft = one(&[config(1, change, Some("1"))]);
        assert_eq!(draft.kind, AlertKind::VaultConfigChanged);
        assert_eq!(draft.level, FlagSeverity::Red, "{change:?}");
        assert_eq!(draft.nonce.as_deref(), Some(change.wire_name()));
    }
}

#[test]
fn an_unknown_change_or_kind_on_a_own_vault_reads_as_red() {
    assert_eq!(
        one(&[config(3, VaultChange::Unknown, None)]).level,
        FlagSeverity::Red
    );
    let unknown = flag(
        1,
        SAFE,
        FlagKind::Unknown,
        FlagSeverity::Caution,
        FlagFacts::Unspecified,
    );
    assert_eq!(one(&[unknown]).level, FlagSeverity::Red);
}

#[test]
fn an_unknown_kind_on_an_unrelated_address_is_ignored() {
    let unknown = flag(
        1,
        SPENDER,
        FlagKind::Unknown,
        FlagSeverity::Red,
        FlagFacts::Unspecified,
    );
    assert!(match_flags(&[unknown], &view(), &[]).is_empty());
}

#[test]
fn a_missing_expiry_is_a_caution() {
    let none = flag(
        1,
        SAFE,
        FlagKind::VaultNoExpiry,
        FlagSeverity::Caution,
        FlagFacts::VaultNoExpiry {
            delay_module: DELAY,
        },
    );
    let draft = one(&[none]);
    assert_eq!(
        (draft.level, draft.nonce.as_deref()),
        (FlagSeverity::Caution, Some("no_expiry"))
    );
}

#[test]
fn a_nonce_move_this_phone_did_not_make_is_a_caution_keyed_by_its_value() {
    let draft = one(&[config(1, VaultChange::DelayNonceSet, Some("6"))]);
    assert_eq!(draft.level, FlagSeverity::Caution);
    assert_eq!(draft.nonce.as_deref(), Some("delay_nonce_set:6"));
}

#[test]
fn a_nonce_move_that_matches_an_own_cancel_makes_no_alert() {
    let own = [OwnCancel {
        chain_id: CHAIN,
        delay: DELAY,
        nonce: U256::from(6),
    }];
    let flags = [config(1, VaultChange::DelayNonceSet, Some("6"))];
    assert!(match_flags(&flags, &view(), &own).is_empty());
}

#[test]
fn an_own_cancel_covers_only_the_nonce_chain_and_delay_it_names() {
    let own = |chain_id, delay, nonce| {
        [OwnCancel {
            chain_id,
            delay,
            nonce: U256::from(nonce),
        }]
    };
    let flags = [config(1, VaultChange::DelayNonceSet, Some("6"))];
    for known in [
        own(CHAIN, DELAY, 7),
        own(1, DELAY, 6),
        own(CHAIN, STRANGER, 6),
    ] {
        assert_eq!(match_flags(&flags, &view(), &known).len(), 1);
    }
}

#[test]
fn an_own_cancel_never_hides_any_other_change() {
    let own = [OwnCancel {
        chain_id: CHAIN,
        delay: DELAY,
        nonce: U256::from(6),
    }];
    let flags = [
        config(1, VaultChange::SafeOwnerAdded, Some("6")),
        config(2, VaultChange::DelayCooldownSet, Some("6")),
        queued(3, 6),
    ];
    assert_eq!(match_flags(&flags, &view(), &own).len(), 3);
}

#[test]
fn matching_is_deterministic_and_keeps_first_seen_order() {
    let flags = [
        hacked(1, TOKEN),
        queued(2, 1),
        hacked(3, SPENDER),
        hacked(4, TOKEN),
    ];
    let first = match_flags(&flags, &view(), &[]);
    assert_eq!(first, match_flags(&flags, &view(), &[]));
    assert_eq!(
        first.iter().map(|d| d.role).collect::<Vec<_>>(),
        vec![AlertRole::Token, AlertRole::Vault, AlertRole::Spender]
    );
}

#[test]
fn a_burst_through_a_drainer_does_not_call_a_merely_held_token_hacked() {
    // A burst names the token whose holders were drained, but the token itself did nothing:
    // the drained holders had approved some other contract. Twenty aged wallets with one unit
    // each, drained by the attacker's own contract, would otherwise put a red "contract hacked"
    // alert on every holder of a major token, at a cost the attacker gets back.
    let burst = flag(
        1,
        TOKEN,
        FlagKind::TransferBurst,
        FlagSeverity::Red,
        FlagFacts::TransferBurst {
            victims: 20,
            window_seconds: 120,
            recipients: 1,
        },
    );
    let drafts = match_flags(&[burst], &view(), &[]);
    assert!(
        drafts
            .iter()
            .all(|d| !(d.kind == AlertKind::ContractHacked && d.role == AlertRole::Token)),
        "{drafts:?}"
    );
}
