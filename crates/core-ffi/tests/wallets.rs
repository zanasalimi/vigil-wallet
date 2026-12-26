#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! The wallet list as native code drives it: every call takes the stored list and returns the
//! next one to store.

mod wallets_support;

use std::sync::Arc;

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use vigil_core_ffi::{
    BookError, FeeInput, GuardianError, HardwareBinding, HardwareError, HardwareKind, KdfParams,
    PairError, PairParams, Pairing, ReasonCode, Reconciled, RecoveredVault, Requester, Seed,
    Session, SignContext, SignError, SignRequest, SlotId, VaultConfig, VaultKey, VaultRole,
    VaultSnapshot, WalletError, WalletKind, book_empty, max_wallets, pad_wallet_address, provision,
    unlock, wallet_list_mark_backed_up, wallet_list_rename, wallet_list_view, wallet_name_check,
};
use wallets_support::{MAIN, wallets};

const PASSWORD: &[u8] = b"plum orbit cascade 48";
const FLOOR: KdfParams = KdfParams {
    memory_kib: 65_536,
    iterations: 3,
    parallelism: 1,
};
const KEY: [u8; 32] = [0x11; 32];
const WATCHED: &str = "0x0000000000000000000000000000000000000B0b";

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

fn hardware() -> Arc<dyn HardwareBinding> {
    Arc::new(Android)
}

fn phone() -> Arc<Session> {
    let provisioned = provision(
        Seed::from_entropy(vec![0x7f; 16]).unwrap(),
        PASSWORD.to_vec(),
        FLOOR,
        None,
        None,
        hardware(),
    )
    .unwrap();
    unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a,
        provisioned.slot_b,
        hardware(),
    )
    .unwrap()
}

fn kinds(list: &[u8]) -> Vec<WalletKind> {
    wallet_list_view(list.to_vec())
        .unwrap()
        .entries
        .into_iter()
        .map(|entry| entry.kind)
        .collect()
}

#[test]
fn a_new_persona_lists_main_and_signs_only_with_keys_it_holds() {
    let session = phone();
    let created = session.wallet_list_create(book_empty(), None).unwrap();
    assert_eq!(created.unlisted, 0);
    let view = wallet_list_view(created.list.clone()).unwrap();
    assert_eq!(view.entries.len(), 1);
    assert_eq!(view.entries[0].name, "Main");
    assert!(view.entries[0].can_sign);

    let watched = session
        .wallet_add_watch(created.list, WATCHED.into(), "Bob".into())
        .unwrap();
    assert_eq!(watched.entry.kind, WalletKind::Watch);
    assert!(!watched.entry.can_sign);
    assert_eq!(session.wallet_addresses(watched.list).unwrap()[1], WATCHED);
}

#[test]
fn a_watch_address_that_is_not_an_address_is_refused() {
    let session = phone();
    for bad in [
        "not an address",
        "0x0000000000000000000000000000000000000000",
    ] {
        assert_eq!(
            session
                .wallet_add_watch(wallets(&session), bad.into(), "Bob".into())
                .err(),
            Some(WalletError::Internal),
            "{bad:?}"
        );
    }
}

#[test]
fn the_list_stops_at_eight_and_derived_accounts_are_never_reused() {
    let session = phone();
    assert_eq!(max_wallets(), 8);
    let mut list = wallets(&session);
    let first = session
        .wallet_add_derived(list.clone(), "Spending".into())
        .unwrap();
    let removed = session
        .wallet_remove(first.list, book_empty(), first.entry.id, None, hardware())
        .unwrap();
    assert_eq!(removed.slot_blob, None);
    let again = session
        .wallet_add_derived(removed.reconciled.list, "Spending".into())
        .unwrap();
    let (WalletKind::Derived { index: before }, WalletKind::Derived { index: after }) =
        (first.entry.kind, again.entry.kind)
    else {
        panic!("derived entries")
    };
    assert!(after > before, "account {before} came back");

    list = again.list;
    for n in 0..6 {
        list = session
            .wallet_add_derived(list, format!("Extra {n}"))
            .unwrap()
            .list;
    }
    assert_eq!(kinds(&list).len(), 8);
    assert!(wallet_list_view(list.clone()).unwrap().full);
    assert_eq!(
        session.wallet_add_derived(list, "Ninth".into()).err(),
        Some(WalletError::Full)
    );
}

#[test]
fn an_imported_key_is_removed_only_with_the_password() {
    let session = phone();
    let list = wallets(&session);
    let preview = session
        .wallet_import_preview(list.clone(), KEY.to_vec())
        .unwrap();
    let imported = session
        .wallet_import(list, KEY.to_vec(), "Old key".into())
        .unwrap();
    assert_eq!(imported.entry.address, preview);
    assert_eq!(imported.entry.kind, WalletKind::Imported { slot: 0 });
    assert_eq!(
        session
            .wallet_import_preview(imported.list.clone(), KEY.to_vec())
            .err(),
        Some(WalletError::KeyHeld)
    );
    assert_eq!(
        session
            .wallet_import_preview(imported.list.clone(), vec![0; 32])
            .err(),
        Some(WalletError::InvalidKey)
    );

    let id = imported.entry.id;
    for password in [None, Some(b"000000".to_vec())] {
        assert_eq!(
            session
                .wallet_remove(
                    imported.list.clone(),
                    book_empty(),
                    id,
                    password,
                    hardware()
                )
                .err(),
            Some(WalletError::WrongPin)
        );
    }
    let removed = session
        .wallet_remove(
            imported.list,
            book_empty(),
            id,
            Some(PASSWORD.to_vec()),
            hardware(),
        )
        .unwrap();
    assert!(removed.slot_blob.is_some());
    assert_eq!(removed.reconciled.unlisted, 0);
    assert_eq!(
        kinds(&removed.reconciled.list),
        vec![WalletKind::Derived { index: 0 }]
    );
}

#[test]
fn a_key_held_without_an_entry_is_listed_again_on_reconcile() {
    let session = phone();
    let list = wallets(&session);
    // The key was sealed but the list write that should have gone with it was lost.
    session
        .wallet_import(list.clone(), KEY.to_vec(), "Old key".into())
        .unwrap();
    let reconciled = session.wallet_list_reconcile(list, book_empty()).unwrap();
    assert!(matches!(
        reconciled.changes.as_slice(),
        [Reconciled::ImportListed { slot: 0, .. }]
    ));
    assert_eq!(kinds(&reconciled.list).len(), 2);
}

#[test]
fn a_vault_owner_account_is_listed_once() {
    let session = phone();
    let added = session.wallet_list_add_owner(wallets(&session), 5).unwrap();
    assert_eq!(added.added.len(), 1);
    assert_eq!(added.added[0].kind, WalletKind::Derived { index: 5 });
    let same = session
        .wallet_list_add_owner(added.list.clone(), 5)
        .unwrap();
    assert!(same.added.is_empty());
    assert_eq!(same.list, added.list);
    assert!(wallet_list_view(same.list).unwrap().next_index >= 6);
    assert_eq!(
        session.wallet_list_add_owner(wallets(&session), 64).err(),
        Some(WalletError::Internal)
    );
}

#[test]
fn discovery_takes_exactly_one_answer_per_address() {
    let session = phone();
    let list = wallets(&session);
    let addresses = session.wallet_discovery_addresses(list.clone()).unwrap();
    assert_eq!(addresses.len(), 16);
    for activity in [vec![false; 15], vec![false; 17]] {
        assert_eq!(
            session
                .wallet_discover(list.clone(), book_empty(), activity)
                .err(),
            Some(WalletError::Internal)
        );
    }
    let mut activity = vec![false; 16];
    activity[3] = true;
    let found = session
        .wallet_discover(list, book_empty(), activity)
        .unwrap();
    assert_eq!(found.added.len(), 1);
    assert_eq!(found.added[0].address, addresses[3]);
}

#[test]
fn a_locked_session_changes_nothing() {
    let session = phone();
    let list = wallets(&session);
    session.lock();
    assert_eq!(
        session
            .wallet_add_derived(list.clone(), "Spending".into())
            .err(),
        Some(WalletError::Locked)
    );
    assert_eq!(
        session.wallet_list_reconcile(list, book_empty()).err(),
        Some(WalletError::Locked)
    );
}

#[test]
fn only_a_derived_wallet_that_signs_can_own_a_vault_or_take_a_sweep() {
    let session = phone();
    let watched = session
        .wallet_add_watch(wallets(&session), WATCHED.into(), "Bob".into())
        .unwrap();
    let params = PairParams {
        chain_id: 11_155_111,
        cooldown_secs: 86_400,
        expiration_secs: 604_800,
    };
    assert_eq!(
        Pairing::begin_main(
            session.clone(),
            watched.list.clone(),
            watched.entry.id,
            "Phone".into(),
            "Ana".into(),
            params,
        )
        .err(),
        Some(PairError::NotAvailable)
    );

    let sweep = |to_wallet| {
        session
            .guardian_sweep(
                book_empty(),
                VaultKey {
                    chain_id: 11_155_111,
                    safe: pad_wallet_address(0),
                },
                watched.list.clone(),
                to_wallet,
                "1000".into(),
                FeeInput {
                    nonce: 0,
                    max_fee_per_gas: "1".into(),
                    max_priority_fee_per_gas: "1".into(),
                    gas_limit: 100_000,
                },
            )
            .err()
    };
    assert_eq!(sweep(watched.entry.id), Some(GuardianError::BadInput));
    // Main passes the check and fails later only because this phone guards no vault.
    assert_ne!(sweep(MAIN), Some(GuardianError::BadInput));
}

#[test]
fn names_are_checked_renamed_and_the_backup_mark_cleared_on_the_list() {
    let session = phone();
    let list = wallets(&session);
    assert_eq!(
        wallet_name_check(list.clone(), "  Savings ".into(), None).unwrap(),
        "Savings"
    );
    assert_eq!(
        wallet_name_check(list.clone(), "main".into(), None).err(),
        Some(WalletError::NameTaken)
    );
    assert_eq!(
        wallet_name_check(list.clone(), "MAIN".into(), Some(MAIN)).unwrap(),
        "MAIN"
    );
    assert_eq!(
        wallet_name_check(list.clone(), String::new(), None).err(),
        Some(WalletError::NameEmpty)
    );

    let renamed = wallet_list_rename(list.clone(), MAIN, "Daily".into()).unwrap();
    assert_eq!(
        wallet_list_view(renamed.clone()).unwrap().entries[0].name,
        "Daily"
    );
    assert_eq!(
        wallet_list_rename(list, 7, "Daily".into()).err(),
        Some(WalletError::UnknownWallet)
    );
    assert!(wallet_list_view(renamed.clone()).unwrap().backup_stale);
    let marked = wallet_list_mark_backed_up(renamed).unwrap();
    let view = wallet_list_view(marked).unwrap();
    assert!(!view.backup_stale);
    assert_eq!(view.entries[0].name, "Daily");
}

#[test]
fn a_book_that_cannot_be_read_is_an_internal_error() {
    let session = phone();
    assert_eq!(
        session.wallet_list_create(vec![0xff; 3], None).err(),
        Some(WalletError::Internal)
    );
}

#[test]
fn legacy_owner_records_can_be_matched_against_every_owner_account() {
    let session = phone();
    let owners = session.owner_account_addresses().unwrap();
    assert_eq!(owners.len(), 64);
    assert_eq!(
        owners[..16],
        session
            .wallet_discovery_addresses(wallets(&session))
            .unwrap()[..]
    );
    assert_eq!(session.first_wallet_index().unwrap(), 0);
    session.lock();
    assert_eq!(
        session.owner_account_addresses().err(),
        Some(WalletError::Locked)
    );
    assert_eq!(
        session.first_wallet_index().err(),
        Some(WalletError::Locked)
    );
}

#[test]
fn a_watch_address_in_mixed_case_must_carry_its_checksum() {
    let session = phone();
    let checksummed = "0x52908400098527886E0F7030069857D2E4169EE7";
    let lower = checksummed.to_lowercase();
    let mut wrong = checksummed.to_owned();
    // One letter flipped in case keeps the address but breaks its checksum.
    let at = checksummed.find('E').unwrap();
    wrong.replace_range(at..=at, "e");
    assert_eq!(
        session
            .wallet_add_watch(wallets(&session), wrong, "Bad".into())
            .err(),
        Some(WalletError::Internal)
    );
    for good in [checksummed.to_owned(), lower] {
        let added = session
            .wallet_add_watch(wallets(&session), good.clone(), "Good".into())
            .unwrap();
        assert_eq!(added.entry.address, checksummed, "{good}");
    }
}

#[test]
fn a_recovered_vault_is_pinned_only_to_the_account_that_derives_its_owner() {
    let session = phone();
    let owners = session.owner_account_addresses().unwrap();
    let vault = |account: u32, owner: &str| RecoveredVault {
        role: VaultRole::Owner,
        account,
        config: VaultConfig {
            chain_id: 11_155_111,
            safe: pad_wallet_address(1),
            delay: pad_wallet_address(2),
            canceller: pad_wallet_address(3),
            owner: owner.to_owned(),
            guardian: pad_wallet_address(4),
            cooldown_secs: 86_400,
            expiration_secs: 604_800,
        },
        found_at: 1,
    };
    let reads = || VaultSnapshot { results: vec![] };
    assert_eq!(
        session
            .recover_vault(book_empty(), vec![], vault(8, &owners[9]), reads(), true)
            .err(),
        Some(BookError::Mismatch)
    );
    // The right account going on to the book is covered where the core reads are built.
    session.lock();
    assert_eq!(
        session
            .recover_vault(book_empty(), vec![], vault(9, &owners[9]), reads(), true)
            .err(),
        Some(BookError::Internal)
    );
}

#[test]
fn the_fallback_list_holds_only_the_first_account_and_needs_an_open_session() {
    let session = phone();
    let fallback = session.wallet_list_fallback().unwrap();
    let view = wallet_list_view(fallback.clone()).unwrap();
    assert_eq!(view.entries.len(), 1);
    assert_eq!(view.entries[0].kind, WalletKind::Derived { index: 0 });
    assert!(view.entries[0].can_sign);
    assert!(!view.discovery_pending);
    assert_eq!(view.entries[0].id, u32::MAX);
    assert_eq!(
        session
            .wallet_add_derived(fallback.clone(), "Spending".into())
            .err(),
        Some(WalletError::Full)
    );
    // An imported key stays out of it: the fallback never reconciles.
    session
        .wallet_import(wallets(&session), [0x11; 32].to_vec(), "Old key".into())
        .unwrap();
    assert_eq!(session.wallet_list_fallback().unwrap(), fallback);
    session.lock();
    assert_eq!(
        session.wallet_list_fallback().err(),
        Some(WalletError::Locked)
    );
}

/// Why a signature for wallet `wallet` of `list` is refused before any sheet is built.
fn refusal(session: &Session, list: Vec<u8>, wallet: u32) -> Option<SignError> {
    let request = SignRequest::PersonalMessage {
        wallet,
        chain_id: 11_155_111,
        message: b"Sign in to Example".to_vec(),
    };
    let context = SignContext {
        requester: Requester::Wallet,
        client_cautions: vec![],
        assets: vec![],
        head: None,
        l1_fee_estimate: None,
        intent: None,
        vaults: vec![],
        permit2_reads: vec![],
    };
    session.prepare(request, vec![], context, list).err()
}

#[test]
fn the_fallback_list_does_not_bring_back_the_id_of_a_removed_wallet() {
    let session = phone();
    let added = session
        .wallet_add_derived(wallets(&session), "Spending".into())
        .unwrap();
    let removed = session
        .wallet_remove(added.list, book_empty(), MAIN, None, hardware())
        .unwrap()
        .reconciled
        .list;
    let not_listed = Some(SignError::Refused {
        reasons: vec![ReasonCode::WalletNotListed],
    });
    assert_eq!(refusal(&session, removed, MAIN), not_listed);
    let fallback = session.wallet_list_fallback().unwrap();
    assert_eq!(refusal(&session, fallback, MAIN), not_listed);
}
