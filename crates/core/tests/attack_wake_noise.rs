#![cfg(feature = "signer")]
#![allow(clippy::unwrap_used, reason = "tests assert by panicking")]

//! Anyone can deploy a vault and queue withdrawals on it for a few cents each. If every vault
//! flag raises the notification on every install, a stranger can make every phone running the
//! app buzz up to the watcher's wake allowance (30 an hour per chain), all day. Users who learn
//! that the notification means nothing turn it off, and then a real queued withdrawal on their
//! own vault reaches nobody before its cooldown ends.

use alloy_primitives::Address;
use vigil_core::alerts::{Flag, FlagFacts, FlagKind, FlagPage, FlagSeverity, wake_matches_page};
use vigil_core::keys::filter::FILTER_LEN;

const CHAIN: u64 = 84_532;

fn stranger_vault_flag(id: u64) -> Flag {
    Flag {
        id,
        chain_id: CHAIN,
        address: Address::repeat_byte(0x77),
        kind: FlagKind::VaultTxQueued,
        severity: FlagSeverity::Red,
        block_number: id,
        published_at: "2026-12-08T10:00:00Z".into(),
        facts: FlagFacts::Unspecified,
    }
}

#[test]
fn a_strangers_vault_flag_does_not_notify_an_install_with_no_vault() {
    // An install whose filter holds nothing this page touches: no spender, token or vault.
    let salt = [3_u8; 32];
    let filter = vec![0_u8; FILTER_LEN];
    let page = FlagPage {
        flags: (1..=30).map(stranger_vault_flag).collect(),
        next: "30".into(),
        has_more: false,
        watcher_head: Vec::new(),
    };

    let notify = wake_matches_page(&page, &salt, &filter).unwrap();

    assert!(
        !notify,
        "thirty queued withdrawals on a stranger's vault raised a notification"
    );
}
