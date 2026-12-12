//! The wake channel is shared by every install, and iOS and Android throttle an app that is
//! woken too often without showing anything. Flags that anyone can cause on any contract must
//! therefore not be able to wake every device without bound, or the wakes that matter, a
//! withdrawal queued on a user's vault, arrive late or not at all.

use alloy_primitives::Address;
use vigil_watcher::types::FlagKind;
use vigil_watcher::wake_cap::VaultWakeCap;

const CHAIN: u64 = 8_453;
const HOUR_START: u64 = 1_000;

#[test]
fn ownership_and_upgrade_events_from_fresh_contracts_cannot_wake_every_device_all_hour() {
    let mut cap = VaultWakeCap::default();
    // One throwaway contract per event, so a per-contract limit does not apply. 360 wakes in
    // an hour is one every ten seconds, the coalescer's floor.
    let admitted = (0..360_u16)
        .filter(|i| {
            let contract = Address::left_padding_from(&i.to_be_bytes());
            let kind = if i % 2 == 0 {
                FlagKind::OwnershipChange
            } else {
                FlagKind::ProxyUpgrade
            };
            cap.admit(CHAIN, contract, kind, HOUR_START + u64::from(*i))
        })
        .count();
    assert!(
        admitted <= 30,
        "{admitted} wakes admitted in one hour for events any contract can emit"
    );
}
