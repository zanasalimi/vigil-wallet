#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The wallet list's key-backed functions: the persona's own addresses and one address per
//! list position.

mod keys_support;

use alloy_primitives::Address;
use keys_support::*;
use vigil_core::keys::{GuardianKey, Session, unlock};
use vigil_core::wallets::{LIST_LEN, MAX_WALLETS, WalletError, WalletList, pad_wallet_address};

const IMPORTED: [u8; 32] = [0x31; 32];

fn session() -> Session {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap()
}

fn derived(session: &Session, index: u32) -> Address {
    session.address(index).unwrap().parse().unwrap()
}

/// (kind, index or slot, id, address, name) rows in the documented layout.
fn list_bytes(next_index: u8, rows: &[(u8, u8, u32, Address, &str)]) -> Vec<u8> {
    let mut out = vec![0u8; LIST_LEN];
    out[..5].copy_from_slice(b"VGWL\x01");
    out[6] = next_index;
    out[8..12].copy_from_slice(&100u32.to_be_bytes());
    out[12] = u8::try_from(rows.len()).unwrap();
    for (i, (kind, field, id, address, name)) in rows.iter().enumerate() {
        let at = 16 + 128 * i;
        out[at] = *kind;
        out[at + 1] = *field;
        out[at + 2..at + 6].copy_from_slice(&id.to_be_bytes());
        out[at + 6..at + 26].copy_from_slice(address.as_slice());
        out[at + 26] = u8::try_from(name.len()).unwrap();
        out[at + 27..at + 27 + name.len()].copy_from_slice(name.as_bytes());
    }
    out
}

#[test]
fn own_addresses_are_this_personas_accounts_imports_and_guardian_keys_only() {
    let mut session = session();
    let imported: Address = session
        .import_key(&IMPORTED)
        .unwrap()
        .key
        .address
        .parse()
        .unwrap();
    let own = session.own_addresses().unwrap();
    assert_eq!(derived(&session, 0).to_checksum(None), TEST_JUNK_ADDRESS_0);
    for index in [0, 1, 37, 63] {
        assert!(own.contains(&derived(&session, index)), "{index}");
    }
    assert!(!own.contains(&derived(&session, 64)));
    assert!(own.contains(&imported));
    for index in [0, 63] {
        let guardian = session
            .guardian_address(GuardianKey::Tree { index })
            .unwrap();
        assert!(own.contains(&guardian));
    }
    // The second persona's accounts are never consulted.
    let decoy: Address = session.decoy_address(0).unwrap().parse().unwrap();
    assert!(!own.contains(&decoy));
    assert!(!own.contains(&Address::repeat_byte(0x42)));
}

#[test]
fn the_first_wallet_index_moves_past_a_reserved_account_zero() {
    let mut session = session();
    assert_eq!(session.first_wallet_index(), 0);
    let account_zero = derived(&session, 0);
    session.reserve_legacy_guardian(account_zero).unwrap();
    assert_eq!(session.first_wallet_index(), 1);
}

#[test]
fn every_position_has_an_address_and_empty_ones_get_the_pads() {
    let mut session = session();
    let imported: Address = session
        .import_key(&IMPORTED)
        .unwrap()
        .key
        .address
        .parse()
        .unwrap();
    let watched = Address::repeat_byte(0x42);
    let list = WalletList::decode(&list_bytes(
        3,
        &[
            (1, 0, 0, derived(&session, 0), "Main"),
            (1, 2, 1, derived(&session, 2), "Wallet 2"),
            (2, 0, 2, imported, "Imported 1"),
            (3, 0, 3, watched, "Watched 1"),
        ],
    ))
    .unwrap();
    let addresses = session.wallet_addresses(&list).unwrap();
    assert_eq!(addresses.len(), MAX_WALLETS);
    assert_eq!(
        addresses[..4],
        [
            derived(&session, 0),
            derived(&session, 2),
            imported,
            watched
        ]
    );
    for position in 4..8u8 {
        assert_eq!(
            addresses[usize::from(position)],
            pad_wallet_address(position)
        );
    }
}

#[test]
fn a_stored_address_that_is_not_its_keys_is_unreadable() {
    let mut session = session();
    let imported: Address = session
        .import_key(&IMPORTED)
        .unwrap()
        .key
        .address
        .parse()
        .unwrap();
    let wrong_derived =
        WalletList::decode(&list_bytes(2, &[(1, 1, 0, derived(&session, 0), "Main")])).unwrap();
    assert_eq!(
        session.wallet_addresses(&wrong_derived),
        Err(WalletError::Unreadable)
    );
    let wrong_import = WalletList::decode(&list_bytes(
        1,
        &[
            (1, 0, 0, derived(&session, 0), "Main"),
            (2, 0, 1, Address::repeat_byte(9), "Imported 1"),
        ],
    ))
    .unwrap();
    assert_eq!(
        session.wallet_addresses(&wrong_import),
        Err(WalletError::Unreadable)
    );
    let empty_slot = WalletList::decode(&list_bytes(
        1,
        &[
            (1, 0, 0, derived(&session, 0), "Main"),
            (2, 5, 1, imported, "Imported 1"),
        ],
    ))
    .unwrap();
    assert_eq!(
        session.wallet_addresses(&empty_slot),
        Err(WalletError::Unreadable)
    );
}

// ---- list lifecycle -------------------------------------------------------------------

use vigil_core::pairing::{PairKey, PairingBook};
use vigil_core::policy::Signer;
use vigil_core::wallets::{
    DISCOVERY_SLOTS, NameProblem, Reconciled, WalletEntry, WalletId, WalletKind, WalletName,
};

fn new_list(session: &Session) -> WalletList {
    session
        .wallet_list_create(&PairingBook::empty(), None)
        .unwrap()
        .list
}

fn names(list: &WalletList) -> Vec<String> {
    list.view()
        .entries
        .iter()
        .map(|e| e.name.as_str().to_owned())
        .collect()
}

fn kinds(list: &WalletList) -> Vec<WalletKind> {
    list.view().entries.iter().map(|e| e.kind).collect()
}

/// A book whose owner pairing is keyed by account `index`.
fn owner_book(index: u32) -> PairingBook {
    let record = vigil_core::pairing::PairedRecord {
        role: vigil_core::pairing::PairRole::Main,
        own: Address::repeat_byte(0x11),
        peer: Address::repeat_byte(0x99),
        peer_pubkey: [2; 33],
        peer_label: "Guardian".to_owned(),
        owner_name: String::new(),
        params: vigil_core::pairing::PairParams {
            chain_id: 84_532,
            cooldown_secs: 86_400,
            expiration_secs: 0,
        },
        created_at: 1,
        transcript: [7; 32],
    };
    PairingBook::empty()
        .paired(record, PairKey::Account { index })
        .unwrap()
}

#[test]
fn a_new_persona_gets_main_at_its_first_account_and_a_pending_discovery() {
    let session = session();
    let created = session
        .wallet_list_create(&PairingBook::empty(), None)
        .unwrap();
    let view = created.list.view();
    assert_eq!(names(&created.list), ["Main"]);
    assert_eq!(view.entries[0].kind, WalletKind::Derived { index: 0 });
    assert_eq!(view.entries[0].address, derived(&session, 0));
    assert_eq!(view.next_index, 1);
    assert!(view.discovery_pending);
    assert!(created.changes.is_empty());
    assert_eq!(created.unlisted, 0);

    let mut reserving = self::session();
    let account_zero = derived(&reserving, 0);
    reserving.reserve_legacy_guardian(account_zero).unwrap();
    let list = new_list(&reserving);
    assert_eq!(kinds(&list), [WalletKind::Derived { index: 1 }]);
    assert_eq!(list.view().first_index, 1);
}

#[test]
fn a_restored_list_is_kept_only_when_it_matches_this_personas_keys() {
    let session = session();
    let saved = session
        .wallet_add_derived(&new_list(&session), "Savings")
        .unwrap()
        .0;
    let restored = session
        .wallet_list_create(&PairingBook::empty(), Some(&saved.encode()))
        .unwrap()
        .list;
    assert_eq!(names(&restored), ["Main", "Savings"]);
    // The list is what the file holds, so the file is not stale.
    assert!(!restored.view().backup_stale);

    let other = list_bytes(1, &[(1, 0, 0, Address::repeat_byte(5), "Main")]);
    for bytes in [other, vec![0; LIST_LEN], vec![1, 2, 3]] {
        let list = session
            .wallet_list_create(&PairingBook::empty(), Some(&bytes))
            .unwrap()
            .list;
        assert_eq!(names(&list), ["Main"]);
        assert!(list.view().discovery_pending);
    }
}

#[test]
fn reconcile_lists_orphan_imports_and_owner_accounts_once() {
    let mut session = session();
    let imported = session.import_key(&IMPORTED).unwrap().key.address;
    let created = session.wallet_list_create(&owner_book(9), None).unwrap();
    assert_eq!(
        names(&created.list),
        ["Main", "Wallet 2", "Imported wallet"]
    );
    assert_eq!(
        created.changes,
        [
            Reconciled::OwnerListed {
                id: WalletId(1),
                index: 9
            },
            Reconciled::ImportListed {
                id: WalletId(2),
                slot: 0
            },
        ]
    );
    let view = created.list.view();
    assert_eq!(view.entries[2].address.to_checksum(None), imported);
    assert_eq!(view.next_index, 10);
    assert!(view.backup_stale);

    let again = session
        .wallet_list_reconcile(&created.list, &owner_book(9))
        .unwrap();
    assert_eq!(again.list, created.list);
    assert!(again.changes.is_empty());
}

#[test]
fn reconcile_on_a_full_list_deletes_nothing_and_counts_what_it_could_not_list() {
    let mut session = session();
    let mut list = new_list(&session);
    for n in 2..=8 {
        list = session
            .wallet_add_derived(&list, &format!("Wallet {n}"))
            .unwrap()
            .0;
    }
    session.import_key(&IMPORTED).unwrap();
    let reconciled = session
        .wallet_list_reconcile(&list, &PairingBook::empty())
        .unwrap();
    assert_eq!(reconciled.list, list);
    assert_eq!(reconciled.unlisted, 1);
    assert_eq!(
        reconciled.changes,
        [Reconciled::Unlisted {
            kind: WalletKind::Imported { slot: 0 }
        }]
    );
}

#[test]
fn a_reserve_flip_drops_account_zero_and_keeps_a_derived_wallet() {
    let mut session = session();
    let list = new_list(&session);
    let two = session.wallet_add_derived(&list, "Savings").unwrap().0;
    let account_zero = derived(&session, 0);
    session.reserve_legacy_guardian(account_zero).unwrap();

    let flipped = session
        .wallet_list_reconcile(&two, &PairingBook::empty())
        .unwrap();
    assert_eq!(names(&flipped.list), ["Savings"]);
    assert_eq!(
        flipped.changes,
        [Reconciled::BecameGuardian {
            id: WalletId(0),
            name: WalletName::parse("Main").unwrap()
        }]
    );
    assert_eq!(flipped.list.view().first_index, 1);

    // Account 0 was the only derived wallet: account 1 takes its place.
    let only = session
        .wallet_list_reconcile(&list, &PairingBook::empty())
        .unwrap()
        .list;
    assert_eq!(kinds(&only), [WalletKind::Derived { index: 1 }]);
    assert_eq!(names(&only), ["Main"]);
    assert!(only.signer(only.view().entries[0].id).is_ok());
}

#[test]
fn derived_wallets_take_the_next_index_and_never_reuse_one() {
    let session = session();
    let list = new_list(&session);
    let (list, second) = session.wallet_add_derived(&list, "Wallet 2").unwrap();
    assert_eq!(second.kind, WalletKind::Derived { index: 1 });
    assert_eq!(second.address, derived(&session, 1));
    assert_eq!(second.id, WalletId(1));
    let list = list.remove(second.id, &PairingBook::empty()).unwrap();
    let (list, third) = session.wallet_add_derived(&list, "Wallet 2").unwrap();
    assert_eq!(third.kind, WalletKind::Derived { index: 2 });
    assert_eq!(third.id, WalletId(2));
    assert_eq!(
        session.wallet_add_derived(&list, "main").err(),
        Some(WalletError::Name(NameProblem::Taken))
    );
    assert_eq!(
        session.wallet_add_derived(&list, "0x71C7a2").err(),
        Some(WalletError::Name(NameProblem::AddressLike))
    );

    let exhausted =
        WalletList::decode(&list_bytes(64, &[(1, 0, 0, derived(&session, 0), "Main")])).unwrap();
    assert_eq!(
        session.wallet_add_derived(&exhausted, "More").err(),
        Some(WalletError::KeysExhausted)
    );
}

#[test]
fn the_list_holds_eight_wallets() {
    let session = session();
    let mut list = new_list(&session);
    for n in 2..=8 {
        list = session
            .wallet_add_derived(&list, &format!("Wallet {n}"))
            .unwrap()
            .0;
    }
    assert!(list.view().full);
    assert_eq!(
        session.wallet_add_derived(&list, "Nine").err(),
        Some(WalletError::Full)
    );
    assert_eq!(
        session
            .wallet_add_watch(&list, Address::repeat_byte(0x42), "Nine")
            .err(),
        Some(WalletError::Full)
    );
}

#[test]
fn watch_entries_take_any_foreign_address_and_never_sign() {
    let mut session = session();
    let imported: Address = session
        .import_key(&IMPORTED)
        .unwrap()
        .key
        .address
        .parse()
        .unwrap();
    let list = new_list(&session);
    let decoy: Address = session.decoy_address(0).unwrap().parse().unwrap();
    let (list, watched) = session.wallet_add_watch(&list, decoy, "Second").unwrap();
    assert_eq!(watched.kind, WalletKind::Watch);
    assert_eq!(list.signer(watched.id), Err(WalletError::NotSigning));
    assert_eq!(
        session.wallet_add_watch(&list, decoy, "Again").err(),
        Some(WalletError::AddressTaken)
    );
    let guardian = session
        .guardian_address(GuardianKey::Tree { index: 5 })
        .unwrap();
    for own in [
        derived(&session, 0),
        derived(&session, 40),
        imported,
        guardian,
    ] {
        assert_eq!(
            session.wallet_add_watch(&list, own, "Mine").err(),
            Some(WalletError::OwnAddress)
        );
    }
    assert!(
        session
            .wallet_add_watch(&list, Address::ZERO, "Zero")
            .is_err()
    );
}

#[test]
fn an_import_is_checked_then_stored_with_its_entry() {
    let mut session = session();
    let list = new_list(&session);
    let address = session.wallet_import_preview(&list, &IMPORTED).unwrap();
    assert!(session.imported_keys().unwrap().is_empty());

    assert_eq!(
        session.wallet_import(&list, &IMPORTED, "main").err(),
        Some(WalletError::Name(NameProblem::Taken))
    );
    assert!(session.imported_keys().unwrap().is_empty());

    let imported = session.wallet_import(&list, &IMPORTED, "Savings").unwrap();
    assert_eq!(imported.entry.kind, WalletKind::Imported { slot: 0 });
    assert_eq!(imported.entry.address, address);
    assert!(imported.list.view().backup_stale);
    assert_eq!(
        imported.list.signer(imported.entry.id),
        Ok(Signer::Imported { slot: 0 })
    );
    assert_eq!(session.imported_keys().unwrap().len(), 1);
    assert!(!imported.slot_blob.is_empty());
    assert_eq!(
        session
            .wallet_import_preview(&imported.list, &IMPORTED)
            .err(),
        Some(WalletError::KeyHeld)
    );
}

#[test]
fn keys_this_persona_holds_or_watches_and_malformed_keys_are_refused() {
    let session = session();
    let list = new_list(&session);
    for bad in [&[0u8; 32][..], &[0xff; 32], &[1; 31], &[1; 33], &[]] {
        assert_eq!(
            session.wallet_import_preview(&list, bad).err(),
            Some(WalletError::InvalidKey)
        );
    }
    let own = vigil_core::derivation::Entropy::from_mnemonic(TEST_JUNK)
        .unwrap()
        .wallet()
        .private_key(7)
        .unwrap();
    assert_eq!(
        session.wallet_import_preview(&list, own.as_slice()).err(),
        Some(WalletError::KeyHeld)
    );
    let preview = session.wallet_import_preview(&list, &IMPORTED).unwrap();
    let (watching, _) = session.wallet_add_watch(&list, preview, "Watched").unwrap();
    assert_eq!(
        session.wallet_import_preview(&watching, &IMPORTED).err(),
        Some(WalletError::WatchExists)
    );
}

#[test]
fn removing_an_import_needs_the_password_and_deletes_the_key() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let list = new_list(&session);
    let imported = session.wallet_import(&list, &IMPORTED, "Savings").unwrap();
    let id = imported.entry.id;
    let book = PairingBook::empty();

    assert!(
        session
            .wallet_remove(&imported.list, &book, id, None, &hardware)
            .is_err()
    );
    assert_eq!(
        session
            .wallet_remove(
                &imported.list,
                &book,
                id,
                Some(b"wrong password 12"),
                &hardware
            )
            .err(),
        Some(WalletError::Key(vigil_core::keys::KeyError::WrongPin))
    );
    assert_eq!(session.imported_keys().unwrap().len(), 1);

    let removed = session
        .wallet_remove(&imported.list, &book, id, Some(PASSWORD), &hardware)
        .unwrap();
    assert!(removed.slot_blob.is_some());
    assert!(session.imported_keys().unwrap().is_empty());
    assert_eq!(names(&removed.reconciled.list), ["Main"]);
    assert_eq!(removed.reconciled.unlisted, 0);
}

#[test]
fn removing_a_derived_wallet_needs_no_password_and_relists_what_now_fits() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let mut list = new_list(&session);
    for n in 2..=8 {
        list = session
            .wallet_add_derived(&list, &format!("Wallet {n}"))
            .unwrap()
            .0;
    }
    session.import_key(&IMPORTED).unwrap();
    let last: WalletEntry = list.view().entries[7].clone();
    let removed = session
        .wallet_remove(&list, &PairingBook::empty(), last.id, None, &hardware)
        .unwrap();
    assert_eq!(removed.slot_blob, None);
    assert_eq!(removed.reconciled.unlisted, 0);
    assert_eq!(
        removed.reconciled.list.view().entries[7].kind,
        WalletKind::Imported { slot: 0 }
    );
    assert_eq!(
        session
            .wallet_remove(&list, &owner_book(7), last.id, None, &hardware)
            .err(),
        Some(WalletError::OwnsVault)
    );
}

#[test]
fn discovery_reads_sixteen_accounts_from_the_first_and_runs_once() {
    let session = session();
    let list = new_list(&session);
    let addresses = session.wallet_discovery_addresses(&list).unwrap();
    assert_eq!(addresses.len(), DISCOVERY_SLOTS);
    for (index, address) in (0u32..).zip(addresses) {
        assert_eq!(address, derived(&session, index));
    }
    let mut activity = [false; DISCOVERY_SLOTS];
    activity[0] = true;
    activity[3] = true;
    activity[5] = true;
    let (found, added) = session
        .wallet_discover(&list, &PairingBook::empty(), &activity)
        .unwrap();
    assert_eq!(
        added.iter().map(|e| e.kind).collect::<Vec<_>>(),
        [
            WalletKind::Derived { index: 3 },
            WalletKind::Derived { index: 5 }
        ]
    );
    assert_eq!(names(&found), ["Main", "Wallet 2", "Wallet 3"]);
    let view = found.view();
    assert_eq!(view.next_index, 6);
    assert!(!view.discovery_pending);
    assert_eq!(
        session
            .wallet_discover(&found, &PairingBook::empty(), &activity)
            .err(),
        Some(WalletError::DiscoveryDone)
    );
    // Nothing active still ends discovery.
    let (quiet, added) = session
        .wallet_discover(&list, &PairingBook::empty(), &[false; DISCOVERY_SLOTS])
        .unwrap();
    assert!(added.is_empty());
    assert!(!quiet.view().discovery_pending);
    assert_eq!(quiet.view().next_index, 1);
}

#[test]
fn discovery_stops_at_the_limit() {
    let session = session();
    let (found, added) = session
        .wallet_discover(
            &new_list(&session),
            &PairingBook::empty(),
            &[true; DISCOVERY_SLOTS],
        )
        .unwrap();
    assert_eq!(added.len(), 7);
    assert!(found.view().full);
    assert_eq!(found.view().next_index, 8);
}

#[test]
fn a_vault_owner_account_is_listed_once_even_below_the_next_index() {
    let session = session();
    let list = new_list(&session);
    let (same, none) = session.wallet_list_add_owner(&list, 0).unwrap();
    assert_eq!((same, none), (list.clone(), None));

    let (list, entry) = session.wallet_list_add_owner(&list, 12).unwrap();
    let entry = entry.unwrap();
    assert_eq!(entry.kind, WalletKind::Derived { index: 12 });
    assert_eq!(entry.address, derived(&session, 12));
    assert_eq!(list.view().next_index, 13);
    let (list, low) = session.wallet_list_add_owner(&list, 4).unwrap();
    assert_eq!(low.unwrap().kind, WalletKind::Derived { index: 4 });
    assert_eq!(list.view().next_index, 13);
    assert!(session.wallet_list_add_owner(&list, 64).is_err());

    let mut full = list;
    while !full.view().full {
        full = session
            .wallet_add_derived(&full, &format!("W {}", full.view().entries.len()))
            .unwrap()
            .0;
    }
    assert_eq!(
        session.wallet_list_add_owner(&full, 30).err(),
        Some(WalletError::Full)
    );
}

#[test]
fn reconcile_lists_owner_account_zero_unless_it_is_reserved() {
    let session = session();
    let list = new_list(&session);
    let (two, _) = session.wallet_add_derived(&list, "Savings").unwrap();
    let without_main = two.remove(WalletId(0), &PairingBook::empty()).unwrap();
    let relisted = session
        .wallet_list_reconcile(&without_main, &owner_book(0))
        .unwrap();
    assert_eq!(
        relisted.changes,
        [Reconciled::OwnerListed {
            id: WalletId(2),
            index: 0
        }]
    );

    let mut guarding = self::session();
    let account_zero = derived(&guarding, 0);
    guarding.reserve_legacy_guardian(account_zero).unwrap();
    let reserved = guarding.wallet_list_create(&owner_book(0), None).unwrap();
    assert!(!kinds(&reserved.list).contains(&WalletKind::Derived { index: 0 }));
    assert!(reserved.changes.is_empty());
    let other = guarding
        .wallet_list_reconcile(&reserved.list, &owner_book(9))
        .unwrap();
    assert!(kinds(&other.list).contains(&WalletKind::Derived { index: 9 }));
}

#[test]
fn only_account_zero_is_refused_as_an_owner_while_it_is_reserved() {
    let mut session = session();
    let account_zero = derived(&session, 0);
    session.reserve_legacy_guardian(account_zero).unwrap();
    let list = new_list(&session);
    assert_eq!(
        session.wallet_list_add_owner(&list, 0).err(),
        Some(WalletError::AccountReserved)
    );
    let (_, added) = session.wallet_list_add_owner(&list, 5).unwrap();
    assert_eq!(added.unwrap().kind, WalletKind::Derived { index: 5 });
}

#[test]
fn a_full_list_previews_no_import_and_each_import_takes_its_own_slot() {
    let mut session = session();
    let mut list = new_list(&session);
    let (watching, _) = session
        .wallet_add_watch(&list, Address::repeat_byte(0x42), "Watched")
        .unwrap();
    // A watch entry for another address does not block the import.
    assert!(session.wallet_import_preview(&watching, &IMPORTED).is_ok());

    let first = session.wallet_import(&list, &IMPORTED, "One").unwrap();
    let second = session
        .wallet_import(&first.list, &[0x32; 32], "Two")
        .unwrap();
    assert_eq!(second.entry.kind, WalletKind::Imported { slot: 1 });
    assert_eq!(session.imported_keys().unwrap().len(), 2);

    list = second.list;
    while !list.view().full {
        list = session
            .wallet_add_derived(&list, &format!("W {}", list.view().entries.len()))
            .unwrap()
            .0;
    }
    assert_eq!(
        session.wallet_import_preview(&list, &[0x33; 32]).err(),
        Some(WalletError::Full)
    );
}

#[test]
fn every_account_that_can_own_a_vault_has_its_address() {
    let session = session();
    let addresses = session.owner_account_addresses().unwrap();
    assert_eq!(addresses.len(), 64);
    for index in [0, 1, 9, 63] {
        assert_eq!(addresses[index as usize], derived(&session, index));
    }
}

/// The native record's "a pin names its owner and its guardian" section, its owner moved to
/// `owner`.
fn legacy_record_owned_by(owner: Address) -> Vec<u8> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../apps/mobile/modules/signer/conformance/record-vectors.json");
    let vectors: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let pin = vectors["defs"]["pin0"].to_string().replace(
        "3c9229289a6125f7fdf1885a77bb12c37a8d3b4a",
        &owner.to_string().to_lowercase()[2..],
    );
    format!(r#"{{"vaults":[{pin}]}}"#).into_bytes()
}

#[test]
fn a_legacy_owner_record_converts_on_any_owner_account_and_no_further() {
    let session = session();
    let accounts = session.owner_account_addresses().unwrap();
    for index in [9u32, 63] {
        let json = legacy_record_owned_by(accounts[index as usize]);
        let book = PairingBook::from_record_json(&json, &accounts).unwrap();
        let pairing = &book.view().pairings[0];
        assert!(pairing.restored);
        assert_eq!(pairing.key, PairKey::Account { index });
        let list = session.wallet_list_create(&book, None).unwrap().list;
        assert!(kinds(&list).contains(&WalletKind::Derived { index }));
    }

    // Account 64 is past every account the wallet list can hold.
    let past = derived(&session, 64);
    let mut longer = accounts.clone();
    longer.push(past);
    assert_eq!(
        PairingBook::from_record_json(&legacy_record_owned_by(past), &longer).err(),
        Some(vigil_core::pairing::BookError::Unreadable)
    );
    assert!(PairingBook::from_record_json(&legacy_record_owned_by(past), &accounts).is_err());
}

#[test]
fn a_reserve_flip_with_every_account_used_keeps_account_zero_as_a_wallet_that_cannot_sign() {
    let mut session = session();
    let account_zero = derived(&session, 0);
    let used_up = WalletList::decode(&list_bytes(64, &[(1, 0, 0, account_zero, "Main")])).unwrap();
    session.reserve_legacy_guardian(account_zero).unwrap();
    let flipped = session
        .wallet_list_reconcile(&used_up, &PairingBook::empty())
        .unwrap();
    assert_eq!(
        WalletList::decode(&flipped.list.encode()),
        Ok(flipped.list.clone())
    );
    assert_eq!(kinds(&flipped.list), [WalletKind::Derived { index: 0 }]);
    assert_eq!(
        flipped.list.signer(WalletId(0)),
        Err(WalletError::AccountReserved)
    );
}

#[test]
fn reconcile_always_writes_a_list_that_reads_back() {
    use proptest::prelude::*;
    use proptest::test_runner::{Config, TestRunner};

    let normal = session();
    let mut reserving = session();
    let account_zero = derived(&reserving, 0);
    reserving.reserve_legacy_guardian(account_zero).unwrap();
    let addresses = normal.owner_account_addresses().unwrap();

    let cases = (
        any::<bool>(),
        1u8..=64,
        proptest::collection::btree_set(0u8..64, 1..=4),
        proptest::option::of(0u32..64),
    );
    TestRunner::new(Config::with_cases(96))
        .run(&cases, |(guarding, next_index, picks, owner)| {
            let session = if guarding { &reserving } else { &normal };
            let picks: Vec<u8> = picks.into_iter().filter(|i| *i < next_index).collect();
            prop_assume!(!picks.is_empty());
            let names: Vec<String> = picks.iter().map(|i| format!("W{i}")).collect();
            let rows: Vec<(u8, u8, u32, Address, &str)> = picks
                .iter()
                .zip(&names)
                .zip(0u32..)
                .map(|((i, name), id)| (1, *i, id, addresses[usize::from(*i)], name.as_str()))
                .collect();
            let list = WalletList::decode(&list_bytes(next_index, &rows)).unwrap();
            let book = owner.map_or_else(PairingBook::empty, owner_book);
            let out = session.wallet_list_reconcile(&list, &book).unwrap();
            prop_assert_eq!(WalletList::decode(&out.list.encode()), Ok(out.list));
            Ok(())
        })
        .unwrap();
}

#[test]
fn discovery_never_lists_an_account_used_before_it_ran() {
    let session = session();
    let list = new_list(&session);
    let (two, second) = session.wallet_add_derived(&list, "Spending").unwrap();
    assert_eq!(second.kind, WalletKind::Derived { index: 1 });
    let removed = two.remove(second.id, &PairingBook::empty()).unwrap();
    let mut activity = [false; 16];
    activity[1] = true;
    activity[2] = true;
    let (found, added) = session
        .wallet_discover(&removed, &PairingBook::empty(), &activity)
        .unwrap();
    assert_eq!(
        added.iter().map(|e| e.kind).collect::<Vec<_>>(),
        [WalletKind::Derived { index: 2 }]
    );
    assert!(!kinds(&found).contains(&WalletKind::Derived { index: 1 }));
}

#[test]
fn only_the_persona_the_phone_was_set_up_with_looks_for_other_wallets() {
    const SECOND: &[u8] = b"quiet harbour lantern 7";
    const THIRD: &[u8] = b"amber kettle northern 9";
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let pending = |session: &Session| new_list(session).view().discovery_pending;

    let first = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    assert!(pending(&first));

    let sealed = first
        .seal_other(Some(PASSWORD), SECOND, None, &hardware)
        .unwrap();
    let second = unlock(SECOND, &provisioned.slot_a, &sealed.slot, &hardware).unwrap();
    assert!(!pending(&second));

    // Setting a second password from the second persona replaces the first one the same way.
    let resealed = second
        .seal_other(Some(SECOND), THIRD, None, &hardware)
        .unwrap();
    let third = unlock(THIRD, &resealed.slot, &sealed.slot, &hardware).unwrap();
    assert!(!pending(&third));
}
