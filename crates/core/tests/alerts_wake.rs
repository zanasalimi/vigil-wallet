#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The push handler's decision: it sees only the union filter and the salt.

mod keys_support;

use alloy_primitives::Address;
use keys_support::*;
use vigil_core::alerts::{
    Flag, FlagFacts, FlagKind, FlagPage, FlagSeverity, WakeError, wake_matches_page,
};
use vigil_core::keys::filter::FILTER_LEN;
use vigil_core::keys::{DEVICE_FLOOR, FilterEntry, SlotMode, provision, unlock};

const CHAIN: u64 = 84_532;
const WATCHED: Address = Address::repeat_byte(0x11);
const STRANGER: Address = Address::repeat_byte(0x99);

struct Install {
    salt: [u8; 32],
    filter: Vec<u8>,
}

fn install() -> Install {
    let hardware = TestHardware::android();
    let provisioned = provision(
        &entropy(),
        SlotMode::Wallet,
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    let real = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let own = [FilterEntry {
        chain_id: CHAIN,
        address: WATCHED,
    }];
    let update = real
        .update_filter(&provisioned.install_salt, &provisioned.filter, &[], &own)
        .unwrap();
    Install {
        salt: provisioned.install_salt,
        filter: update.filter,
    }
}

fn flag(address: Address, kind: FlagKind) -> Flag {
    Flag {
        id: 1,
        chain_id: CHAIN,
        address,
        kind,
        severity: FlagSeverity::Red,
        block_number: 1,
        published_at: "2026-12-08T10:00:00Z".into(),
        facts: FlagFacts::Unspecified,
    }
}

fn page(flags: Vec<Flag>) -> FlagPage {
    FlagPage {
        flags,
        next: "1".into(),
        has_more: false,
        watcher_head: Vec::new(),
    }
}

fn wakes(install: &Install, flags: Vec<Flag>) -> bool {
    wake_matches_page(&page(flags), &install.salt, &install.filter).unwrap()
}

#[test]
fn a_flag_on_a_watched_address_wakes() {
    let install = install();
    assert!(wakes(&install, vec![flag(WATCHED, FlagKind::HackedList)]));
    assert!(wakes(
        &install,
        vec![
            flag(STRANGER, FlagKind::HackedList),
            flag(WATCHED, FlagKind::ProxyUpgrade)
        ]
    ));
}

#[test]
fn a_flag_on_a_stranger_stays_quiet() {
    let install = install();
    assert!(!wakes(
        &install,
        vec![flag(STRANGER, FlagKind::TransferBurst)]
    ));
    assert!(!wakes(&install, Vec::new()));
}

#[test]
fn the_same_address_on_another_chain_stays_quiet() {
    let install = install();
    let mut other = flag(WATCHED, FlagKind::HackedList);
    other.chain_id = 1;
    assert!(!wakes(&install, vec![other]));
}

#[test]
fn a_vault_flag_wakes_only_the_install_that_watches_that_vault() {
    let install = install();
    for kind in [
        FlagKind::VaultTxQueued,
        FlagKind::VaultConfigChange,
        FlagKind::VaultNoExpiry,
    ] {
        assert!(wakes(&install, vec![flag(WATCHED, kind)]), "{kind:?}");
        assert!(!wakes(&install, vec![flag(STRANGER, kind)]), "{kind:?}");
    }
}

#[test]
fn a_kind_this_build_does_not_know_wakes() {
    assert!(wakes(&install(), vec![flag(STRANGER, FlagKind::Unknown)]));
}

#[test]
fn a_common_contract_wakes_whoever_the_persona_is() {
    let install = install();
    let permit2 =
        Address::parse_checksummed("0x000000000022D473030F116dDEE9F6B43aC78BA3", None).unwrap();
    let mut common = flag(permit2, FlagKind::HackedList);
    common.chain_id = 11_155_111;
    assert!(wakes(&install, vec![common]));
}

#[test]
fn a_filter_without_the_installs_salt_does_not_match() {
    let install = install();
    let other_salt = [7u8; 32];
    let page = page(vec![flag(WATCHED, FlagKind::HackedList)]);
    assert!(!wake_matches_page(&page, &other_salt, &install.filter).unwrap());
}

#[test]
fn wrong_sized_install_state_is_an_error_not_a_miss() {
    let install = install();
    let page = page(vec![flag(WATCHED, FlagKind::HackedList)]);
    assert_eq!(
        wake_matches_page(&page, &install.salt[..31], &install.filter),
        Err(WakeError::BadSalt)
    );
    assert_eq!(
        wake_matches_page(&page, &install.salt, &install.filter[..FILTER_LEN - 1]),
        Err(WakeError::BadFilter)
    );
}

#[test]
fn the_filter_has_the_same_size_and_fill_with_one_persona_or_two() {
    let hardware = TestHardware::android();
    let provisioned = provision(
        &entropy(),
        SlotMode::Wallet,
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    let real = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let fill = |filter: &[u8]| -> usize {
        filter
            .iter()
            .map(|b| usize::from(b & 0x0f) + usize::from(b >> 4))
            .sum()
    };
    let one = real
        .update_filter(&provisioned.install_salt, &provisioned.filter, &[], &[])
        .unwrap();
    let sealed = real
        .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &hardware)
        .unwrap();
    let decoy = unlock(
        SECOND_PASSWORD,
        &provisioned.slot_a,
        &sealed.slot,
        &hardware,
    )
    .unwrap();
    let busy: Vec<FilterEntry> = (0..=200u8)
        .map(|b| FilterEntry {
            chain_id: CHAIN,
            address: Address::repeat_byte(b),
        })
        .collect();
    let two = decoy
        .update_filter(&provisioned.install_salt, &one.filter, &[], &busy)
        .unwrap();
    assert_eq!(one.filter.len(), two.filter.len());
    assert_eq!(fill(&provisioned.filter), fill(&one.filter));
    assert_eq!(fill(&one.filter), fill(&two.filter));
}
