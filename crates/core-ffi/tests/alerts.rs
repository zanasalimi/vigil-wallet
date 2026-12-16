#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The alert surface as the app calls it: a signed page in, records out, matching against a
//! persona's view, and the push handler's decision from install state alone.

mod wallets_support;

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use wallets_support::account;

use ed25519_dalek::SigningKey;
use hmac::{Hmac, KeyInit, Mac};
use serde_json::json;
use sha2::Sha256;
use vigil_core::keys::filter::{FILTER_LEN, entry_hash, insert};
use vigil_core::signed_response::{ResponseHeader, sign_response};
use vigil_core_ffi::{
    AlertKind, AlertRole, Allowance, ApprovalRef, FilterEntry, FlagFacts, FlagKind, FlagSeverity,
    HardwareBinding, HardwareError, HardwareKind, KdfParams, KeyError, OwnCancel, Seed, SlotId,
    TokenRef, TrustAnchor, VaultChange, VerifyError, WatchView, WatchedVault, install_trust_anchor,
    match_flags, new_unlimited_approvals, parse_flags, provision, unlock, wake_matches,
};

const SAFE: &str = "0x52908400098527886E0F7030069857D2E4169EE7";
const DELAY: &str = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const SPENDER: &str = "0x1111111111111111111111111111111111111111";
const WATCHED: [u8; 20] = [0x11; 20];
// `SAFE` as bytes.
const SAFE_BYTES: [u8; 20] = [
    0x52, 0x90, 0x84, 0x00, 0x09, 0x85, 0x27, 0x88, 0x6E, 0x0F, 0x70, 0x30, 0x06, 0x98, 0x57, 0xD2,
    0xE4, 0x16, 0x9E, 0xE7,
];
const REQUEST: [u8; 32] = [3; 32];
const FLOOR: KdfParams = KdfParams {
    memory_kib: 65_536,
    iterations: 3,
    parallelism: 1,
};

fn server_key() -> SigningKey {
    SigningKey::from_bytes(&[9; 32])
}

fn install() {
    install_trust_anchor(TrustAnchor::Custom {
        public_key: server_key().verifying_key().to_bytes().to_vec(),
    })
    .unwrap();
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn envelope(body: &[u8], request: &[u8; 32], issued_at: u64) -> Vec<u8> {
    let header = ResponseHeader {
        chain_id: 0,
        block_number: 0,
        issued_at,
        expires_at: issued_at + 60,
    };
    sign_response(&server_key(), request, &header, body)
}

fn flag(id: u64, address: &str, kind: &str, facts: serde_json::Value) -> serde_json::Value {
    json!({
        "id": id.to_string(), "chain_id": "84532", "address": address, "kind": kind,
        "severity": "red", "block_number": "7311920",
        "published_at": "2026-12-08T10:00:00Z", "facts": facts,
    })
}

fn page(flags: &[serde_json::Value]) -> Vec<u8> {
    json!({"flags": flags, "next": "9", "has_more": false,
           "watcher_head": [{"chain_id": "84532", "block_number": "7311925"}]})
    .to_string()
    .into_bytes()
}

fn signed_page(flags: &[serde_json::Value]) -> Vec<u8> {
    envelope(&page(flags), &REQUEST, now())
}

#[test]
fn a_signed_page_comes_back_as_records() {
    install();
    let burst = flag(
        1,
        SPENDER,
        "transfer_burst",
        json!({"victims": 31, "window_seconds": 240, "recipients": 2}),
    );
    let parsed = parse_flags(signed_page(&[burst]), REQUEST.to_vec()).unwrap();
    assert_eq!((parsed.next.as_str(), parsed.has_more), ("9", false));
    assert_eq!(parsed.watcher_head[0].chain_id, "84532");
    let record = &parsed.flags[0];
    assert_eq!(record.id, "1");
    assert_eq!(record.chain_id, "84532");
    assert_eq!(record.kind, FlagKind::TransferBurst);
    assert_eq!(record.severity, FlagSeverity::Red);
    assert_eq!(record.address, "0x1111111111111111111111111111111111111111");
    assert_eq!(
        record.facts,
        FlagFacts::TransferBurst {
            victims: 31,
            window_seconds: 240,
            recipients: 2
        }
    );
}

#[test]
fn a_page_for_another_request_or_with_a_bad_signature_is_refused() {
    install();
    let signed = signed_page(&[]);
    assert_eq!(
        parse_flags(signed.clone(), vec![4; 32]).unwrap_err(),
        VerifyError::BadSignature
    );
    let other = SigningKey::from_bytes(&[8; 32]);
    let header = ResponseHeader {
        chain_id: 0,
        block_number: 0,
        issued_at: now(),
        expires_at: now() + 60,
    };
    let forged = sign_response(&other, &REQUEST, &header, &page(&[]));
    assert_eq!(
        parse_flags(forged, REQUEST.to_vec()).unwrap_err(),
        VerifyError::UnknownKey
    );
    assert_eq!(
        parse_flags(signed, vec![3; 31]).unwrap_err(),
        VerifyError::Malformed
    );
}

#[test]
fn an_expired_page_is_refused() {
    install();
    let old = envelope(&page(&[]), &REQUEST, now() - 3_600);
    assert_eq!(
        parse_flags(old, REQUEST.to_vec()).unwrap_err(),
        VerifyError::Expired
    );
}

#[test]
fn a_correctly_signed_body_that_is_not_a_page_is_malformed() {
    install();
    for body in [
        &b"{}"[..],
        b"[]",
        b"not json",
        br#"{"flags":[{"id":"1"}],"next":"1","has_more":false}"#,
    ] {
        let signed = envelope(body, &REQUEST, now());
        assert_eq!(
            parse_flags(signed, REQUEST.to_vec()).unwrap_err(),
            VerifyError::Malformed,
            "{}",
            String::from_utf8_lossy(body)
        );
    }
}

fn view() -> WatchView {
    WatchView {
        approvals: vec![ApprovalRef {
            chain_id: "84532".into(),
            spender: SPENDER.into(),
        }],
        tokens: vec![TokenRef {
            chain_id: "84532".into(),
            token: "0x2222222222222222222222222222222222222222".into(),
        }],
        vaults: vec![WatchedVault {
            chain_id: "84532".into(),
            safe: SAFE.into(),
            delay: DELAY.into(),
        }],
    }
}

fn records(flags: &[serde_json::Value]) -> Vec<vigil_core_ffi::FlagRecord> {
    install();
    parse_flags(signed_page(flags), REQUEST.to_vec())
        .unwrap()
        .flags
}

#[test]
fn matching_follows_the_view_and_ignores_the_case_of_an_address() {
    let flags = records(&[
        flag(1, SPENDER, "hacked_list", json!({"reference": "x"})),
        flag(
            2,
            "0x9999999999999999999999999999999999999999",
            "hacked_list",
            json!({"reference": "x"}),
        ),
    ]);
    let mut shouting = view();
    shouting.approvals[0].spender = SPENDER.to_uppercase().replace("0X", "0x");
    for view in [view(), shouting] {
        let drafts = match_flags(flags.clone(), view, Vec::new()).unwrap();
        assert_eq!(drafts.len(), 1);
        assert_eq!(drafts[0].kind, AlertKind::ContractHacked);
        assert_eq!(drafts[0].level, FlagSeverity::Red);
        assert_eq!(drafts[0].role, AlertRole::Spender);
        assert_eq!(drafts[0].flag_id, "1");
        assert_eq!(drafts[0].nonce, None);
        assert_eq!(drafts[0].key, format!("contract_hacked|84532|{}|", SPENDER));
    }
}

#[test]
fn a_flag_for_a_vault_outside_the_view_never_makes_a_draft() {
    let queued = json!({"delay_module": DELAY, "queue_nonce": "7", "queued_at": "1",
                        "tx_hash": "ab".repeat(32), "to": SAFE, "value": "1", "operation": 0});
    let flags = records(&[flag(1, SAFE, "vault_tx_queued", queued)]);
    let none = WatchView {
        vaults: Vec::new(),
        ..view()
    };
    assert!(
        match_flags(flags.clone(), none, Vec::new())
            .unwrap()
            .is_empty()
    );
    let drafts = match_flags(flags, view(), Vec::new()).unwrap();
    assert_eq!(drafts.len(), 1);
    assert_eq!(drafts[0].kind, AlertKind::VaultWithdrawalQueued);
    assert_eq!(drafts[0].nonce.as_deref(), Some("7"));
    assert_eq!(drafts[0].role, AlertRole::Vault);
}

#[test]
fn an_own_cancel_hides_its_nonce_flag_and_nothing_else() {
    let moved =
        |value: &str| json!({"delay_module": DELAY, "change": "delay_nonce_set", "value": value});
    let flags = records(&[
        flag(1, SAFE, "vault_config_change", moved("6")),
        flag(2, SAFE, "vault_config_change", moved("9")),
    ]);
    let own = vec![OwnCancel {
        chain_id: "84532".into(),
        delay: DELAY.into(),
        nonce: "6".into(),
    }];
    let drafts = match_flags(flags, view(), own).unwrap();
    assert_eq!(drafts.len(), 1);
    assert_eq!(drafts[0].nonce.as_deref(), Some("delay_nonce_set:9"));
    assert_eq!(drafts[0].level, FlagSeverity::Caution);
    assert_eq!(
        drafts[0].facts,
        FlagFacts::VaultConfigChange {
            delay_module: DELAY.into(),
            change: VaultChange::DelayNonceSet,
            value: Some("9".into()),
        }
    );
}

#[test]
fn malformed_view_entries_and_records_are_skipped_not_matched() {
    let mut flags = records(&[flag(1, SPENDER, "hacked_list", json!({"reference": "x"}))]);
    let mut bad_view = view();
    bad_view.approvals[0].chain_id = "eighty".into();
    assert!(
        match_flags(flags.clone(), bad_view, Vec::new())
            .unwrap()
            .is_empty()
    );
    flags[0].address = "0x12".into();
    assert!(match_flags(flags, view(), Vec::new()).unwrap().is_empty());
}

fn install_state() -> (Vec<u8>, Vec<u8>) {
    let salt = [5u8; 32];
    let mut filter = vec![0u8; FILTER_LEN];
    insert(&mut filter, &entry_hash(&salt, 84_532, &WATCHED)).unwrap();
    (salt.to_vec(), filter)
}

#[test]
fn the_push_handler_wakes_for_a_watched_address_and_a_watched_vault_only() {
    install();
    let (salt, filter) = install_state();
    let wake_with = |filter: &[u8], flags: &[serde_json::Value]| {
        wake_matches(
            signed_page(flags),
            REQUEST.to_vec(),
            salt.clone(),
            filter.to_vec(),
        )
        .unwrap()
    };
    let wake = |flags: &[serde_json::Value]| wake_with(&filter, flags);
    assert!(wake(&[flag(
        1,
        SPENDER,
        "hacked_list",
        json!({"reference": "x"})
    )]));
    assert!(!wake(&[flag(
        1,
        "0x9999999999999999999999999999999999999999",
        "hacked_list",
        json!({"reference": "x"})
    )]));
    assert!(!wake(&[]));
    let vault_flag = flag(1, SAFE, "vault_no_expiry", json!({"delay_module": DELAY}));
    // A vault nobody here owns stays quiet; the install that owns it is woken.
    assert!(!wake(std::slice::from_ref(&vault_flag)));
    let mut owner_filter = filter.clone();
    insert(
        &mut owner_filter,
        &entry_hash(&salt_bytes(), 84_532, &SAFE_BYTES),
    )
    .unwrap();
    assert!(wake_with(&owner_filter, &[vault_flag]));
}

fn salt_bytes() -> [u8; 32] {
    [5u8; 32]
}

#[test]
fn the_push_handler_refuses_what_it_cannot_verify_or_read() {
    install();
    let (salt, filter) = install_state();
    let hostile = envelope(br#"{"flags":"all of them"}"#, &REQUEST, now());
    assert_eq!(
        wake_matches(hostile, REQUEST.to_vec(), salt.clone(), filter.clone()).unwrap_err(),
        VerifyError::Malformed
    );
    assert_eq!(
        wake_matches(signed_page(&[]), vec![0; 32], salt.clone(), filter.clone()).unwrap_err(),
        VerifyError::BadSignature
    );
    assert_eq!(
        wake_matches(
            signed_page(&[]),
            REQUEST.to_vec(),
            salt[..8].to_vec(),
            filter
        )
        .unwrap_err(),
        VerifyError::Internal
    );
}

struct Android;

impl HardwareBinding for Android {
    fn kind(&self) -> HardwareKind {
        HardwareKind::Hmac
    }

    fn derive(&self, slot: SlotId, input: Vec<u8>) -> Result<Vec<u8>, HardwareError> {
        let letter = match slot {
            SlotId::A => b'A',
            SlotId::B => b'B',
        };
        let mut mac = Hmac::<Sha256>::new_from_slice(&[letter; 32]).unwrap();
        mac.update(&input);
        Ok(mac.finalize().into_bytes().to_vec())
    }
}

#[test]
fn a_session_updates_its_share_of_the_filter_and_names_its_decoy() {
    install();
    let hardware: Arc<dyn HardwareBinding> = Arc::new(Android);
    let seed = Seed::from_entropy(vec![0x7f; 16]).unwrap();
    let provisioned = provision(
        seed,
        b"plum orbit cascade 48".to_vec(),
        FLOOR,
        None,
        None,
        hardware.clone(),
    )
    .unwrap();
    let session = unlock(
        b"plum orbit cascade 48".to_vec(),
        provisioned.slot_a.clone(),
        provisioned.slot_b.clone(),
        hardware,
    )
    .unwrap();
    let own = vec![
        FilterEntry {
            chain_id: "84532".into(),
            address: SPENDER.into(),
        },
        FilterEntry {
            chain_id: "not a number".into(),
            address: SPENDER.into(),
        },
    ];
    let update = session
        .update_filter(
            provisioned.install_salt.clone(),
            provisioned.filter.clone(),
            Vec::new(),
            own,
        )
        .unwrap();
    assert_eq!(update.filter.len(), FILTER_LEN);
    assert_eq!(update.inserts.len(), 256 * 32);
    let page = signed_page(&[flag(1, SPENDER, "hacked_list", json!({"reference": "x"}))]);
    assert!(
        wake_matches(
            page,
            REQUEST.to_vec(),
            provisioned.install_salt.clone(),
            update.filter.clone()
        )
        .unwrap()
    );
    assert_eq!(
        session
            .update_filter(vec![0; 3], update.filter, update.inserts, Vec::new())
            .unwrap_err(),
        KeyError::Internal
    );

    let decoy = session.decoy_address(0).unwrap();
    assert_eq!(decoy.len(), 42);
    assert_ne!(decoy, account(&session, 0).unwrap());
    assert_eq!(
        session.decoy_address(1 << 31),
        Err(KeyError::IndexOutOfRange)
    );
    session.lock();
    assert_eq!(session.decoy_address(0), Err(KeyError::Locked));
}

fn allowance(spender: &str, amount: &str, block: &str) -> Allowance {
    Allowance {
        chain_id: "1".to_owned(),
        token: "0xdAC17F958D2ee523a2206206994597C13D831ec7".to_owned(),
        spender: spender.to_owned(),
        amount: amount.to_owned(),
        block_number: block.to_owned(),
    }
}

#[test]
fn a_new_unlimited_approval_comes_back_as_a_draft_the_app_can_show() {
    let max = "115792089237316195423570985008687907853269984665640564039457584007913129639935";
    let previous = vec![allowance(SPENDER, "500000000", "20")];
    let current = vec![
        allowance(SPENDER, max, "21"),
        // An entry the app could not have stored is ignored, not fatal.
        allowance("0x12", max, "21"),
    ];
    let drafts = new_unlimited_approvals(Some(previous), current.clone()).unwrap();
    assert_eq!(drafts.len(), 1);
    let draft = &drafts[0];
    assert_eq!(draft.kind, AlertKind::UnlimitedApproval);
    assert_eq!(draft.level, FlagSeverity::Caution);
    assert_eq!(draft.role, AlertRole::Spender);
    assert_eq!(draft.chain_id, "1");
    assert_eq!(draft.address, SPENDER);
    assert_eq!(
        draft.token.as_deref(),
        Some("0xdAC17F958D2ee523a2206206994597C13D831ec7")
    );
    assert_eq!(draft.block_number, "21");
    assert_eq!(
        draft.key,
        "unlimited_approval|1|0x1111111111111111111111111111111111111111|\
         0xdac17f958d2ee523a2206206994597c13d831ec7"
    );
    assert!(new_unlimited_approvals(None, current).unwrap().is_empty());
}
