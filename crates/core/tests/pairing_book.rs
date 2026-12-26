#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! The pairing book's transitions: what each one adds, and every way the book refuses to let a
//! key sign for a vault it should not.

mod book_support;
mod keys_support;
mod pairing_support;

use alloy_primitives::{Address, U256};
use book_support::*;
use pairing_support::Key;
use vigil_core::pairing::{
    BookError, GuardianKey, MAX_GUARDED_VAULTS, MAX_INACTIVE_PINS, MAX_OWNED_VAULTS, PairKey,
    PairRole, PairedRecord, PairingBook, PinState, RecoveredVault, VaultKey, VaultPin, VaultRole,
    check_not_self, move_frame,
};
use vigil_core::vault::{VaultConfig, VaultSnapshot, config_from_chain};

/// The pins the signing context gets, without the role each carries.
fn pins(book: &PairingBook) -> Vec<VaultPin> {
    book.vault_refs().into_iter().map(VaultPin::from).collect()
}

fn unused() -> [bool; 64] {
    [false; 64]
}

#[test]
fn an_owner_pins_the_vault_of_its_plan_and_keeps_it_once_the_chain_shows_it() {
    let p = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(p.owner.clone(), owner_key())
        .unwrap();
    let book = book.planned(&id(&p.owner), salt(7)).unwrap();
    let config = planned(&p.owner, salt(7));
    let pin = pin_of(&config);
    let book = book.provisional(&id(&p.owner), pin).unwrap();
    assert_eq!(book.view().vaults[0].state, PinState::Provisional);
    assert_eq!(pins(&book), vec![pin]);

    let checked = book.verified(key_of(&pin), &healthy(&config)).unwrap();
    let view = checked.view();
    assert_eq!(view.vaults[0].state, PinState::Checked);
    assert_eq!(view.vaults[0].role, VaultRole::Owner);
    assert_eq!(checked.role_of(key_of(&pin)), Some(VaultRole::Owner));
    // The plan is spent: the same salt cannot pin a second vault.
    assert_eq!(
        checked.provisional(&id(&p.owner), pin_of(&planned(&p.owner, salt(8)))),
        Err(BookError::WrongState)
    );
}

#[test]
fn an_owner_pin_must_come_from_its_outstanding_plan() {
    let p = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(p.owner.clone(), owner_key())
        .unwrap();
    let pin = pin_of(&planned(&p.owner, salt(7)));
    assert_eq!(
        book.provisional(&id(&p.owner), pin),
        Err(BookError::WrongState)
    );
    let book = book.planned(&id(&p.owner), salt(9)).unwrap();
    assert_eq!(
        book.provisional(&id(&p.owner), pin),
        Err(BookError::Mismatch)
    );
}

#[test]
fn reads_that_differ_from_the_pin_leave_it_unchecked() {
    let p = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(p.owner.clone(), owner_key())
        .unwrap();
    let book = book.planned(&id(&p.owner), salt(7)).unwrap();
    let config = planned(&p.owner, salt(7));
    let book = book.provisional(&id(&p.owner), pin_of(&config)).unwrap();
    let mut other = config.clone();
    other.guardian = Address::repeat_byte(9);
    assert_eq!(
        book.verified(key_of(&pin_of(&config)), &healthy(&other)),
        Err(BookError::Mismatch)
    );
    assert_eq!(book.view().vaults[0].state, PinState::Provisional);
}

#[test]
fn a_pin_that_is_not_between_the_pairings_two_ends_is_refused() {
    let p = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(p.guardian.clone(), guardian_key(&p.guardian, 0))
        .unwrap();
    let mut pin = pin_of(&planned(&p.guardian, salt(1)));
    pin.owner = Address::repeat_byte(5);
    assert_eq!(
        book.provisional(&id(&p.guardian), pin),
        Err(BookError::Mismatch)
    );
}

#[test]
fn a_guardian_only_cancels_for_vaults_it_guards_and_never_for_its_own() {
    let owner_side = pairing(1, 2);
    let guardian_side = pairing(3, 4);
    let (book, owned) = owning(&PairingBook::empty(), &owner_side.owner, 1);
    let (book, guarded) = guarding(&book, &guardian_side.guardian, 0, 2);

    assert!(book.guarded(key_of(&guarded)).is_ok());
    assert_eq!(book.guarded(key_of(&owned)), Err(BookError::NotPaired));
    let mut other_chain = key_of(&guarded);
    other_chain.chain_id = 8_453;
    assert_eq!(book.guarded(other_chain), Err(BookError::NotPaired));
    let unknown = key_of(&pin_of(&planned(&guardian_side.guardian, salt(3))));
    assert_eq!(book.guarded(unknown), Err(BookError::NotPaired));

    let forgotten = book.forget(key_of(&guarded)).unwrap();
    assert_eq!(
        forgotten.guarded(key_of(&guarded)),
        Err(BookError::NotPaired)
    );
}

#[test]
fn a_safe_is_in_at_most_one_active_pin_whatever_the_transition() {
    let first = pairing(1, 2);
    let second = pairing(1, 3);
    let (book, pin) = owning(&PairingBook::empty(), &first.owner, 1);

    // As a guarded vault of another pairing on the same book.
    let guard = pairing(5, 6);
    let book2 = book
        .paired(guard.guardian.clone(), guardian_key(&guard.guardian, 0))
        .unwrap();
    let mut clash = pin;
    clash.owner = guard.guardian.peer;
    clash.guardian = guard.guardian.own;
    assert_eq!(
        book2.provisional(&id(&guard.guardian), clash),
        Err(BookError::AlreadyPaired)
    );

    // Through a move frame naming the same Safe.
    let config = config_of(&clash, 172_800);
    let handing = pairing(5, 6);
    let frame = move_frame(
        &handing.phones.main_key,
        &handing.owner,
        pin.safe,
        pin.delay,
        pin.canceller,
    )
    .unwrap();
    let book3 = book
        .paired(handing.guardian.clone(), guardian_key(&handing.guardian, 1))
        .unwrap();
    assert_eq!(
        book3.joined(&id(&handing.guardian), &frame, &healthy(&config)),
        Err(BookError::AlreadyPaired)
    );

    // Through a second owner pairing that plans the same salt: the Safe address depends on
    // the owner and the salt only, so the plan rebinds the same Safe to another guardian.
    let book4 = book.paired(second.owner.clone(), owner_key()).unwrap();
    let book4 = book4.planned(&id(&second.owner), salt(1)).unwrap();
    let rebound = pin_of(&planned(&second.owner, salt(1)));
    assert_eq!(rebound.safe, pin.safe);
    assert_eq!(
        book4.provisional(&id(&second.owner), rebound),
        Err(BookError::AlreadyPaired)
    );

    // Through recovery in the other role.
    let recovered = RecoveredVault {
        role: VaultRole::Guardian,
        account: 0,
        config: config_of(&pin, 172_800),
        found_at: 1,
    };
    assert_eq!(
        book.recovered(
            &[(GuardianKey::Tree { index: 0 }, pin.guardian)],
            &recovered,
            &healthy(&config_of(&pin, 172_800)),
            true,
        )
        .map(|r| r.pinned),
        Err(BookError::AlreadyPaired)
    );
}

#[test]
fn the_same_pairing_cannot_join_twice() {
    let p = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(p.owner.clone(), owner_key())
        .unwrap();
    assert_eq!(
        book.paired(p.owner.clone(), owner_key()),
        Err(BookError::AlreadyPaired)
    );
}

#[test]
fn a_second_pairing_with_a_peer_that_holds_a_checked_vault_is_refused() {
    let p = pairing(1, 2);
    let (book, _) = guarding(&PairingBook::empty(), &p.guardian, 0, 1);
    let again = pairing(1, 7);
    // The guardian's peer is the owner's account, which is the same in both exchanges.
    assert_eq!(again.guardian.peer, p.guardian.peer);
    assert_eq!(
        book.paired(again.guardian.clone(), guardian_key(&again.guardian, 1)),
        Err(BookError::AlreadyPaired)
    );
}

#[test]
fn a_paired_record_reads_back_whole_for_the_exchange_checks() {
    let p = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(p.owner.clone(), owner_key())
        .unwrap()
        .paired(p.guardian.clone(), guardian_key(&p.guardian, 0));
    // One persona cannot hold both ends of the same pairing.
    assert_eq!(book, Err(BookError::AlreadyPaired));
    for (record, key) in [
        (&p.owner, owner_key()),
        (&p.guardian, guardian_key(&p.guardian, 0)),
    ] {
        let book = PairingBook::empty().paired(record.clone(), key).unwrap();
        assert_eq!(book.pairing(&id(record)).unwrap().record(), *record);
        assert_eq!(book.pairing(&id(&pairing(1, 3).owner)), None);
    }
}

#[test]
fn a_newer_owner_pairing_with_the_same_guardian_takes_over_an_unused_one() {
    let first = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(first.owner.clone(), owner_key())
        .unwrap();
    let again = pairing(1, 2);
    let book = book.paired(again.owner.clone(), owner_key()).unwrap();
    let view = book.view();
    assert_eq!(view.pairings.len(), 1);
    assert_eq!(view.pairings[0].id, id(&again.owner));
}

#[test]
fn pairing_again_with_the_same_guardian_carries_an_unchecked_vault_along() {
    let first = pairing(1, 2);
    let pin = pin_of(&planned(&first.owner, salt(1)));
    // A checked vault with another guardian does not hold this one back.
    let (book, _) = owning(&PairingBook::empty(), &pairing(1, 5).owner, 9);
    let book = book
        .paired(first.owner.clone(), owner_key())
        .unwrap()
        .planned(&id(&first.owner), salt(1))
        .unwrap()
        .provisional(&id(&first.owner), pin)
        .unwrap();
    let again = pairing(1, 2);
    let book = book.paired(again.owner.clone(), owner_key()).unwrap();
    let view = book.view();
    assert_eq!(view.pairings.len(), 2);
    let moved = view.vaults.iter().find(|v| v.vault == pin).unwrap();
    assert_eq!(moved.pairing, id(&again.owner));
    assert_eq!(moved.state, PinState::Provisional);
}

#[test]
fn another_account_takes_over_a_guardian_that_holds_no_vault_yet() {
    let first = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(first.owner.clone(), owner_key())
        .unwrap();
    let other_account = pairing(3, 2);
    let book = book
        .paired(other_account.owner.clone(), owner_key())
        .unwrap();
    let view = book.view();
    assert_eq!(view.pairings.len(), 1);
    assert_eq!(view.pairings[0].own, other_account.owner.own);
}

#[test]
fn a_new_owner_pairing_drops_only_the_owner_pairing_that_never_reached_a_vault() {
    let waiting_guardian = pairing(7, 8).guardian;
    let abandoned = pairing(1, 2).owner;
    let book = PairingBook::empty()
        .paired(waiting_guardian.clone(), guardian_key(&waiting_guardian, 0))
        .unwrap()
        .paired(abandoned, owner_key())
        .unwrap();
    let next = pairing(1, 3).owner;
    let book = book.paired(next.clone(), owner_key()).unwrap();
    let mut ids: Vec<_> = book.view().pairings.iter().map(|p| p.id).collect();
    ids.sort();
    let mut expected = vec![id(&waiting_guardian), id(&next)];
    expected.sort();
    assert_eq!(ids, expected);
}

#[test]
fn pinning_the_same_vault_again_changes_nothing_and_a_different_one_is_refused() {
    let p = pairing(1, 2);
    let pin = pin_of(&planned(&p.guardian, salt(1)));
    let book = PairingBook::empty()
        .paired(p.guardian.clone(), guardian_key(&p.guardian, 0))
        .unwrap()
        .provisional(&id(&p.guardian), pin)
        .unwrap();
    assert_eq!(book.provisional(&id(&p.guardian), pin), Ok(book.clone()));
    let mut other_canceller = pin;
    other_canceller.canceller = Address::repeat_byte(0x44);
    assert_eq!(
        book.provisional(&id(&p.guardian), other_canceller),
        Err(BookError::AlreadyPaired)
    );
}

#[test]
fn an_owner_pins_only_the_contracts_its_plan_derives() {
    let p = pairing(1, 2);
    let pin = pin_of(&planned(&p.owner, salt(1)));
    let book = PairingBook::empty()
        .paired(p.owner.clone(), owner_key())
        .unwrap()
        .planned(&id(&p.owner), salt(1))
        .unwrap();
    let edits: [fn(&mut VaultPin); 3] = [
        |pin| pin.safe = Address::repeat_byte(0x51),
        |pin| pin.delay = Address::repeat_byte(0x52),
        |pin| pin.canceller = Address::repeat_byte(0x53),
    ];
    for edit in edits {
        let mut wrong = pin;
        edit(&mut wrong);
        assert_eq!(
            book.provisional(&id(&p.owner), wrong),
            Err(BookError::Mismatch)
        );
    }
    assert!(book.provisional(&id(&p.owner), pin).is_ok());
}

#[test]
fn a_new_plan_replaces_the_owners_unchecked_vault_and_nothing_guarded() {
    let owner = pairing(1, 2).owner;
    let guarded = pairing(5, 6).guardian;
    let guarded_pin = pin_of(&planned(&guarded, salt(7)));
    let first = pin_of(&planned(&owner, salt(1)));
    let second = pin_of(&planned(&owner, salt(2)));
    let book = PairingBook::empty()
        .paired(guarded.clone(), guardian_key(&guarded, 0))
        .unwrap()
        .provisional(&id(&guarded), guarded_pin)
        .unwrap()
        .paired(owner.clone(), owner_key())
        .unwrap()
        .planned(&id(&owner), salt(1))
        .unwrap()
        .provisional(&id(&owner), first)
        .unwrap()
        .planned(&id(&owner), salt(2))
        .unwrap()
        .provisional(&id(&owner), second)
        .unwrap();
    let mut pins: Vec<_> = pins(&book).into_iter().map(|v| v.safe).collect();
    pins.sort();
    let mut expected = vec![guarded_pin.safe, second.safe];
    expected.sort();
    assert_eq!(pins, expected);
}

#[test]
fn another_account_cannot_take_over_a_guardian_whose_vault_is_waiting_for_its_check() {
    let first = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(first.owner.clone(), owner_key())
        .unwrap()
        .planned(&id(&first.owner), salt(1))
        .unwrap();
    let book = book
        .provisional(&id(&first.owner), pin_of(&planned(&first.owner, salt(1))))
        .unwrap();
    let other_account = pairing(3, 2);
    assert_eq!(other_account.owner.peer, first.owner.peer);
    assert_eq!(
        book.paired(other_account.owner.clone(), owner_key()),
        Err(BookError::AlreadyPaired)
    );
}

#[test]
fn a_persona_owns_at_most_four_vaults() {
    let mut book = PairingBook::empty();
    for n in 0..MAX_OWNED_VAULTS {
        let seed = u8::try_from(n).unwrap();
        book = owning(&book, &pairing(1, 10 + seed).owner, seed).0;
    }
    let fifth = pairing(1, 20);
    assert_eq!(
        book.paired(fifth.owner.clone(), owner_key()),
        Err(BookError::OwnedFull)
    );
    // A forgotten vault frees its place.
    let first = book.view().vaults[0].vault;
    let book = book.forget(key_of(&first)).unwrap();
    assert!(book.paired(fifth.owner.clone(), owner_key()).is_ok());
}

#[test]
fn a_waiting_owner_pairing_cannot_plan_once_a_recovered_vault_fills_the_last_place() {
    let mut book = PairingBook::empty();
    for n in 0..MAX_OWNED_VAULTS - 1 {
        let seed = u8::try_from(n).unwrap();
        book = owning(&book, &pairing(1, 10 + seed).owner, seed).0;
    }
    let waiting = pairing(1, 20).owner;
    let book = book.paired(waiting.clone(), owner_key()).unwrap();
    // A guarded vault takes no owned place.
    let (book, _) = guarding(&book, &pairing(50, 51).guardian, 0, 7);
    assert!(book.planned(&id(&waiting), salt(1)).is_ok());
    let found = planned(&pairing(1, 30).owner, salt(9));
    let vault = RecoveredVault {
        role: VaultRole::Owner,
        account: 0,
        config: found.clone(),
        found_at: 5,
    };
    let book = book
        .recovered(&[], &vault, &healthy(&found), true)
        .unwrap()
        .book;
    assert_eq!(
        book.planned(&id(&waiting), salt(1)),
        Err(BookError::OwnedFull)
    );
}

#[test]
fn a_full_guardian_refuses_at_the_code_confirmation_before_any_vault_is_planned() {
    let mut book = PairingBook::empty();
    for n in 0..MAX_GUARDED_VAULTS {
        let seed = u8::try_from(n).unwrap();
        let p = pairing(30 + seed, 130 + seed);
        book = guarding(&book, &p.guardian, seed, seed).0;
    }
    let ninth = pairing(60, 160);
    assert_eq!(
        book.paired(ninth.guardian.clone(), guardian_key(&ninth.guardian, 20)),
        Err(BookError::GuardingFull)
    );
    let first = book.view().vaults[0].vault;
    let book = book.forget(key_of(&first)).unwrap();
    assert!(
        book.paired(ninth.guardian.clone(), guardian_key(&ninth.guardian, 20))
            .is_ok()
    );
}

#[test]
fn a_guardian_pairing_waiting_for_its_vault_holds_a_place() {
    let mut book = PairingBook::empty();
    for n in 0..MAX_GUARDED_VAULTS {
        let seed = u8::try_from(n).unwrap();
        let p = pairing(30 + seed, 130 + seed);
        book = book
            .paired(p.guardian.clone(), guardian_key(&p.guardian, seed))
            .unwrap();
    }
    let ninth = pairing(60, 160);
    assert_eq!(
        book.paired(ninth.guardian.clone(), guardian_key(&ninth.guardian, 20)),
        Err(BookError::GuardingFull)
    );
    // Abandoning frees what was reserved for pairings that never got a vault.
    let book = book.abandon();
    assert!(book.view().pairings.is_empty());
}

#[test]
fn a_full_guardian_makes_room_only_from_the_oldest_unchecked_pin_of_the_same_owner() {
    // Another owner's vault, still unchecked, is first in line and must not be the one taken.
    let waiting = pairing(29, 129).guardian;
    let waiting_pin = pin_of(&planned(&waiting, salt(9)));
    let mut book = PairingBook::empty()
        .paired(waiting.clone(), guardian_key(&waiting, 40))
        .unwrap()
        .provisional(&id(&waiting), waiting_pin)
        .unwrap();
    for n in 1..MAX_GUARDED_VAULTS - 1 {
        let seed = u8::try_from(n).unwrap();
        book = guarding(&book, &pairing(30 + seed, 130 + seed).guardian, seed, seed).0;
    }
    let busy = pairing(70, 170);
    let book = book
        .paired(busy.guardian.clone(), guardian_key(&busy.guardian, 30))
        .unwrap();
    let first = pin_of(&planned(&busy.guardian, salt(1)));
    let second = pin_of(&planned(&busy.guardian, salt(2)));
    let book = book.provisional(&id(&busy.guardian), first).unwrap();
    let book = book.provisional(&id(&busy.guardian), second).unwrap();
    let refs = pins(&book);
    assert!(!refs.contains(&first));
    assert!(refs.contains(&second));
    assert!(refs.contains(&waiting_pin));
    assert_eq!(refs.len(), MAX_GUARDED_VAULTS);
}

#[test]
fn guardian_key_indices_are_used_once_and_skip_what_the_chain_shows_in_use() {
    let book = PairingBook::empty();
    assert_eq!(book.next_guardian_index(&unused()), Ok(0));
    // Starting a pairing consumes nothing: only a confirmed one joins the book.
    assert_eq!(book.next_guardian_index(&unused()), Ok(0));
    let p = pairing(1, 2);
    let book = book
        .paired(p.guardian.clone(), guardian_key(&p.guardian, 0))
        .unwrap();
    assert_eq!(book.next_guardian_index(&unused()), Ok(1));
    let mut chain = unused();
    chain[1] = true;
    chain[2] = true;
    assert_eq!(book.next_guardian_index(&chain), Ok(3));
    assert_eq!(
        book.next_guardian_index(&[true; 64]),
        Err(BookError::KeysExhausted)
    );
    let other = pairing(3, 5);
    assert_eq!(
        book.paired(other.guardian.clone(), guardian_key(&other.guardian, 0)),
        Err(BookError::WrongState)
    );
    // Nor may two pairings share one guardian key under different indices.
    let same_key = pairing(6, 2);
    assert_eq!(
        book.paired(
            same_key.guardian.clone(),
            guardian_key(&same_key.guardian, 7)
        ),
        Err(BookError::WrongState)
    );
}

#[test]
fn a_new_pairing_never_takes_the_legacy_key_or_an_index_past_the_tree() {
    let p = pairing(1, 2);
    let legacy = PairKey::Guardian {
        key: GuardianKey::Legacy,
        address: p.guardian.own,
    };
    assert_eq!(
        PairingBook::empty().paired(p.guardian.clone(), legacy),
        Err(BookError::WrongState)
    );
    assert_eq!(
        PairingBook::empty().paired(p.guardian.clone(), guardian_key(&p.guardian, 64)),
        Err(BookError::WrongState)
    );
    assert_eq!(
        PairingBook::empty().paired(p.owner.clone(), guardian_key(&p.guardian, 0)),
        Err(BookError::WrongState)
    );
    // Text the exchange would refuse is not taken from a stored record either.
    let mut hidden_label = p.owner.clone();
    hidden_label.peer_label = "Pixel\u{202e}8".into();
    let mut hidden_name = p.guardian.clone();
    hidden_name.owner_name = "Ana\u{200b}".into();
    assert_eq!(
        PairingBook::empty().paired(hidden_label, owner_key()),
        Err(BookError::Mismatch)
    );
    assert_eq!(
        PairingBook::empty().paired(hidden_name, guardian_key(&p.guardian, 0)),
        Err(BookError::Mismatch)
    );
    let elsewhere = PairKey::Guardian {
        key: GuardianKey::Tree { index: 0 },
        address: Address::repeat_byte(3),
    };
    assert_eq!(
        PairingBook::empty().paired(p.guardian.clone(), elsewhere),
        Err(BookError::Mismatch)
    );
}

#[test]
fn guardian_reserve_addresses_fill_every_guarded_slot() {
    let empty = PairingBook::empty().guardian_addresses();
    assert_eq!(empty.len(), MAX_GUARDED_VAULTS);
    assert_eq!(
        empty.to_vec(),
        vigil_core::vault::pad_guardian_addresses(CHAIN)
    );
    let p = pairing(1, 2);
    let (book, pin) = guarding(&PairingBook::empty(), &p.guardian, 0, 1);
    let filled = book.guardian_addresses();
    assert_eq!(filled[0], pin.guardian);
    assert_eq!(filled[1..], empty[1..]);
}

#[test]
fn an_owner_replaces_its_guardian_only_with_the_old_guardians_signature_and_the_chain_showing_it() {
    let old = pairing(1, 2);
    let new = pairing(1, 3);
    let (book, pin) = owning(&PairingBook::empty(), &old.owner, 1);
    let mut replacement = pin;
    replacement.guardian = new.owner.peer;
    replacement.canceller = Address::repeat_byte(0x44);
    let shown = healthy(&config_of(&replacement, old.owner.params.cooldown_secs));

    let staged = book
        .staged(key_of(&pin), replacement, new.owner.clone(), U256::from(4))
        .unwrap();
    assert_eq!(staged.view().successors.len(), 1);
    assert_eq!(
        staged.replaced(key_of(&pin), &shown),
        Err(BookError::WrongState)
    );

    let signed = staged.cosigned(key_of(&pin)).unwrap();
    let unchanged = healthy(&config_of(&pin, old.owner.params.cooldown_secs));
    assert_eq!(
        signed.replaced(key_of(&pin), &unchanged),
        Err(BookError::Mismatch)
    );

    let done = signed.replaced(key_of(&pin), &shown).unwrap();
    assert_eq!(pins(&done), vec![replacement]);
    let view = done.view();
    let active = view
        .vaults
        .iter()
        .find(|v| v.state == PinState::Checked)
        .unwrap();
    assert_eq!(active.pairing, id(&new.owner));
    assert!(view.vaults.iter().any(|v| v.state
        == PinState::Inactive {
            successor: new.owner.peer
        }));
    assert!(view.successors.is_empty());
    // The pairing that was replaced is retired for good: going back to that guardian takes a
    // new pairing.
    let mut back = replacement;
    back.guardian = old.owner.peer;
    back.canceller = Address::repeat_byte(0x45);
    assert_eq!(
        done.staged(key_of(&pin), back, old.owner.clone(), U256::from(5)),
        Err(BookError::Mismatch)
    );
}

#[test]
fn a_replacement_may_name_a_pairing_with_the_new_guardian_already_in_the_book() {
    let old = pairing(1, 2);
    let new = pairing(1, 3);
    let (book, pin) = owning(&PairingBook::empty(), &old.owner, 1);
    let book = book.paired(new.owner.clone(), owner_key()).unwrap();
    let mut replacement = pin;
    replacement.guardian = new.owner.peer;
    replacement.canceller = Address::repeat_byte(0x44);
    let staged = book
        .staged(key_of(&pin), replacement, new.owner.clone(), U256::from(4))
        .unwrap();
    assert_eq!(staged.view().successors[0].pairing.id, id(&new.owner));
}

#[test]
fn a_replacement_may_change_only_the_guardian_and_its_canceller() {
    let old = pairing(1, 2);
    let new = pairing(1, 3);
    let (book, pin) = owning(&PairingBook::empty(), &old.owner, 1);
    let mut replacement = pin;
    replacement.guardian = new.owner.peer;
    let mut moved_delay = replacement;
    moved_delay.delay = Address::repeat_byte(1);
    assert_eq!(
        book.staged(key_of(&pin), moved_delay, new.owner.clone(), U256::ZERO),
        Err(BookError::Mismatch)
    );
    let mut other_guardian = replacement;
    other_guardian.guardian = Address::repeat_byte(2);
    assert_eq!(
        book.staged(key_of(&pin), other_guardian, new.owner.clone(), U256::ZERO),
        Err(BookError::Mismatch)
    );
    // The successor must be this owner's pairing with the new guardian on the vault's network,
    // and each field is checked on its own.
    let edits: [fn(&mut PairedRecord); 3] = [
        |record| record.role = PairRole::Guardian,
        |record| record.own = Address::repeat_byte(9),
        |record| record.params.chain_id = 1,
    ];
    for edit in edits {
        let mut successor = new.owner.clone();
        edit(&mut successor);
        assert_eq!(
            book.staged(key_of(&pin), replacement, successor, U256::ZERO),
            Err(BookError::Mismatch)
        );
    }
    let mut same_guardian = pin;
    same_guardian.canceller = Address::repeat_byte(3);
    assert_eq!(
        book.staged(key_of(&pin), same_guardian, old.owner.clone(), U256::ZERO),
        Err(BookError::Mismatch)
    );
    assert!(
        book.staged(key_of(&pin), replacement, new.owner.clone(), U256::ZERO)
            .is_ok()
    );
    // A guarded vault is not the owner's to replace.
    let g = pairing(5, 6);
    let (guard_book, guarded) = guarding(&PairingBook::empty(), &g.guardian, 0, 1);
    let mut theirs = guarded;
    theirs.guardian = new.owner.peer;
    assert_eq!(
        guard_book.staged(key_of(&guarded), theirs, new.owner.clone(), U256::ZERO),
        Err(BookError::NotPaired)
    );
}

#[test]
fn attempts_for_one_safe_step_are_kept_up_to_eight_and_a_later_step_starts_afresh() {
    let old = pairing(1, 2);
    let new = pairing(1, 3);
    let (mut book, pin) = owning(&PairingBook::empty(), &old.owner, 1);
    let attempt = |n: u8| {
        let mut r = pin;
        r.guardian = new.owner.peer;
        r.canceller = Address::repeat_byte(0x40 + n);
        r
    };
    for n in 0..8 {
        book = book
            .staged(key_of(&pin), attempt(n), new.owner.clone(), U256::from(4))
            .unwrap();
    }
    assert_eq!(
        book.staged(key_of(&pin), attempt(8), new.owner.clone(), U256::from(4)),
        Err(BookError::AttemptsExhausted)
    );
    // The same attempt again adds nothing.
    assert!(
        book.staged(key_of(&pin), attempt(3), new.owner.clone(), U256::from(4))
            .is_ok()
    );
    let later = book
        .staged(key_of(&pin), attempt(9), new.owner.clone(), U256::from(5))
        .unwrap();
    // Any earlier attempt the chain might still show is recognised before the step moves on.
    let shown = healthy(&config_of(&attempt(2), old.owner.params.cooldown_secs));
    let signed = book.cosigned(key_of(&pin)).unwrap();
    assert_eq!(
        signed.replaced(key_of(&pin), &shown),
        Err(BookError::WrongState)
    );
    assert_eq!(
        later
            .cosigned(key_of(&pin))
            .unwrap()
            .replaced(key_of(&pin), &shown),
        Err(BookError::Mismatch)
    );
}

#[test]
fn a_guardian_hands_over_only_to_a_real_new_guardian_of_the_same_vault() {
    let p = pairing(1, 2);
    let (book, pin) = guarding(&PairingBook::empty(), &p.guardian, 0, 1);
    let mut replacement = pin;
    replacement.guardian = Address::repeat_byte(0x11);
    replacement.canceller = Address::repeat_byte(0x22);
    let edits: [fn(&mut VaultPin); 5] = [
        |pin| pin.chain_id = 1,
        |pin| pin.safe = Address::repeat_byte(0x61),
        |pin| pin.delay = Address::repeat_byte(0x62),
        |pin| pin.owner = Address::repeat_byte(0x63),
        |pin| pin.guardian = Address::ZERO,
    ];
    for edit in edits {
        let mut wrong = replacement;
        edit(&mut wrong);
        assert_eq!(
            book.handing_over(key_of(&pin), wrong, U256::from(2)),
            Err(BookError::Mismatch)
        );
    }
    let mut same_guardian = replacement;
    same_guardian.guardian = pin.guardian;
    assert_eq!(
        book.handing_over(key_of(&pin), same_guardian, U256::from(2)),
        Err(BookError::Mismatch)
    );
    assert!(
        book.handing_over(key_of(&pin), replacement, U256::from(2))
            .is_ok()
    );
}

#[test]
fn the_guardian_that_was_replaced_stops_guarding_only_when_the_chain_shows_the_staged_change() {
    let p = pairing(1, 2);
    let (book, pin) = guarding(&PairingBook::empty(), &p.guardian, 0, 1);
    let mut replacement = pin;
    replacement.guardian = Address::repeat_byte(0x11);
    replacement.canceller = Address::repeat_byte(0x22);
    let shown = healthy(&config_of(&replacement, p.guardian.params.cooldown_secs));
    // Without a staged change, a claim that the vault moved changes nothing.
    assert_eq!(
        book.replaced(key_of(&pin), &shown),
        Err(BookError::NotPaired)
    );

    let staged = book
        .handing_over(key_of(&pin), replacement, U256::from(2))
        .unwrap();
    let done = staged.replaced(key_of(&pin), &shown).unwrap();
    assert_eq!(done.guarded(key_of(&pin)), Err(BookError::NotPaired));
    assert!(pins(&done).is_empty());
    // The key that guarded it can still return its reserve.
    assert_eq!(
        done.guardian_key_for(key_of(&pin)),
        Ok(guardian_key(&p.guardian, 0))
    );
    assert!(done.uses_guardian_words());
    // The retired pairing still owns its key: another owner cannot be guarded with it, even
    // under an index of its own.
    let again = pairing(3, 2);
    assert_eq!(again.guardian.own, p.guardian.own);
    assert_eq!(
        done.paired(again.guardian.clone(), guardian_key(&again.guardian, 1)),
        Err(BookError::WrongState)
    );
}

#[test]
fn the_new_guardian_takes_a_moved_vault_only_from_its_owner_and_as_the_chain_shows_it() {
    let new = pairing(1, 3);
    let old = pairing(1, 2);
    let (_, pin) = owning(&PairingBook::empty(), &old.owner, 1);
    let mut moved = pin;
    moved.guardian = new.guardian.own;
    moved.canceller = Address::repeat_byte(0x33);
    let book = PairingBook::empty()
        .paired(new.guardian.clone(), guardian_key(&new.guardian, 0))
        .unwrap();
    let frame = move_frame(
        &new.phones.main_key,
        &new.owner,
        moved.safe,
        moved.delay,
        moved.canceller,
    )
    .unwrap();
    let reads = healthy(&config_of(&moved, new.guardian.params.cooldown_secs));
    let joined = book.joined(&id(&new.guardian), &frame, &reads).unwrap();
    assert_eq!(pins(&joined), vec![moved]);
    assert!(joined.uses_guardian_words());

    let forged = move_frame(
        &Key::new(99),
        &new.owner,
        moved.safe,
        moved.delay,
        moved.canceller,
    );
    assert!(forged.is_err());
    let wrong_reads = healthy(&config_of(&pin, new.guardian.params.cooldown_secs));
    assert_eq!(
        book.joined(&id(&new.guardian), &frame, &wrong_reads),
        Err(BookError::Mismatch)
    );
}

#[test]
fn a_moved_vault_takes_the_place_its_waiting_pairing_holds_and_no_more() {
    let new = pairing(1, 3);
    let old = pairing(1, 2);
    let mut book = PairingBook::empty();
    for n in 1..MAX_GUARDED_VAULTS {
        let seed = u8::try_from(n).unwrap();
        book = guarding(&book, &pairing(40 + seed, 140 + seed).guardian, seed, seed).0;
    }
    let book = book
        .paired(new.guardian.clone(), guardian_key(&new.guardian, 0))
        .unwrap();
    let moved_frame = |salt_byte: u8| {
        let (_, pin) = owning(&PairingBook::empty(), &old.owner, salt_byte);
        let mut moved = pin;
        moved.guardian = new.guardian.own;
        moved.canceller = Address::repeat_byte(salt_byte);
        let frame = move_frame(
            &new.phones.main_key,
            &new.owner,
            moved.safe,
            moved.delay,
            moved.canceller,
        )
        .unwrap();
        let reads = healthy(&config_of(&moved, new.guardian.params.cooldown_secs));
        (frame, reads)
    };
    let (frame, reads) = moved_frame(1);
    let book = book.joined(&id(&new.guardian), &frame, &reads).unwrap();
    assert_eq!(pins(&book).len(), MAX_GUARDED_VAULTS);
    let (frame, reads) = moved_frame(2);
    assert_eq!(
        book.joined(&id(&new.guardian), &frame, &reads),
        Err(BookError::GuardingFull)
    );
}

#[test]
fn forgetting_keeps_only_the_newest_eight_inactive_pins() {
    let mut book = PairingBook::empty();
    let mut forgotten = Vec::new();
    for n in 0..=MAX_INACTIVE_PINS {
        let seed = u8::try_from(n).unwrap();
        let (next, pin) = guarding(&book, &pairing(100 + seed, 200 + seed).guardian, seed, seed);
        book = next.forget(key_of(&pin)).unwrap();
        forgotten.push(pin);
    }
    let view = book.view();
    assert_eq!(view.vaults.len(), MAX_INACTIVE_PINS);
    assert!(!view.vaults.iter().any(|v| v.vault == forgotten[0]));
    // The retired pairing of the dropped pin goes with it.
    assert_eq!(view.pairings.len(), MAX_INACTIVE_PINS);
    assert_eq!(
        book.guardian_key_for(key_of(&forgotten[0])),
        Err(BookError::NotPaired)
    );
}

#[test]
fn a_guarded_vault_found_again_signs_with_the_key_that_guards_it() {
    let p = pairing(1, 2);
    let config = planned(&p.guardian, salt(4));
    let reads = healthy(&config);
    let vault = RecoveredVault {
        role: VaultRole::Guardian,
        account: 0,
        config: config.clone(),
        found_at: 5,
    };
    let candidates: Vec<(GuardianKey, Address)> = (0..64)
        .map(|i| {
            let address = if i == 9 {
                config.guardian
            } else {
                Address::repeat_byte(i + 1)
            };
            (GuardianKey::Tree { index: i }, address)
        })
        .chain([(GuardianKey::Legacy, Address::repeat_byte(0xee))])
        .collect();

    let declined = PairingBook::empty()
        .recovered(&candidates, &vault, &reads, false)
        .unwrap();
    assert!(!declined.pinned);
    assert_eq!(declined.book, PairingBook::empty());

    let found = PairingBook::empty()
        .recovered(&candidates, &vault, &reads, true)
        .unwrap();
    assert!(found.pinned);
    assert!(!found.reserve_account_zero);
    let view = found.book.view();
    assert!(view.pairings[0].restored);
    assert_eq!(
        view.pairings[0].key,
        PairKey::Guardian {
            key: GuardianKey::Tree { index: 9 },
            address: config.guardian
        }
    );
    assert_eq!(found.book.next_guardian_index(&unused()), Ok(0));

    let legacy: Vec<(GuardianKey, Address)> = vec![(GuardianKey::Legacy, config.guardian)];
    let reserved = PairingBook::empty()
        .recovered(&legacy, &vault, &reads, true)
        .unwrap();
    assert!(reserved.reserve_account_zero);

    assert_eq!(
        PairingBook::empty()
            .recovered(&candidates[..9], &vault, &reads, true)
            .map(|r| r.pinned),
        Err(BookError::NoMatchingKey)
    );
    assert_eq!(
        PairingBook::empty()
            .recovered(
                &candidates,
                &vault,
                &VaultSnapshot { results: vec![] },
                true
            )
            .map(|r| r.pinned),
        Err(BookError::Mismatch)
    );
}

#[test]
fn recovered_guarded_vaults_fill_the_slots_and_a_forgotten_one_comes_back() {
    let found = |n: u8| {
        let p = pairing(60 + n, 160 + n);
        let config = planned(&p.guardian, salt(n));
        let vault = RecoveredVault {
            role: VaultRole::Guardian,
            account: 0,
            config: config.clone(),
            found_at: 5,
        };
        let candidates = vec![(GuardianKey::Tree { index: n }, config.guardian)];
        (vault, candidates, healthy(&config))
    };
    let mut book = PairingBook::empty();
    for n in 1..MAX_GUARDED_VAULTS {
        let seed = u8::try_from(n).unwrap();
        book = guarding(&book, &pairing(40 + seed, 140 + seed).guardian, seed, seed).0;
    }
    let (vault, candidates, reads) = found(20);
    let book = book
        .recovered(&candidates, &vault, &reads, true)
        .unwrap()
        .book;
    assert_eq!(pins(&book).len(), MAX_GUARDED_VAULTS);
    let (ninth, ninth_keys, ninth_reads) = found(21);
    assert_eq!(
        book.recovered(&ninth_keys, &ninth, &ninth_reads, true)
            .map(|r| r.pinned),
        Err(BookError::GuardingFull)
    );

    let key = VaultKey {
        chain_id: vault.config.chain_id,
        safe: vault.config.safe,
    };
    let forgotten = book.forget(key).unwrap();
    let back = forgotten
        .recovered(&candidates, &vault, &reads, true)
        .unwrap();
    assert!(back.pinned);
    assert_eq!(pins(&back.book).len(), MAX_GUARDED_VAULTS);
    assert_eq!(back.book.role_of(key), Some(VaultRole::Guardian));
}

#[test]
fn an_owned_vault_found_again_needs_no_answer_when_its_pairing_vouches_for_the_guardian() {
    let p = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(p.owner.clone(), owner_key())
        .unwrap();
    let config = planned(&p.owner, salt(3));
    let vault = RecoveredVault {
        role: VaultRole::Owner,
        account: 0,
        config: config.clone(),
        found_at: 5,
    };
    let found = book
        .recovered(&[], &vault, &healthy(&config), false)
        .unwrap();
    assert!(found.pinned);
    assert_eq!(found.book.view().vaults[0].pairing, id(&p.owner));
    // The pairing vouches only for a vault on its own network with its own cooldown.
    for edit in [
        |c: &mut VaultConfig| c.cooldown_secs = 86_400,
        |c: &mut VaultConfig| c.chain_id = 11_155_111,
    ] {
        let mut other = config.clone();
        edit(&mut other);
        let elsewhere = RecoveredVault {
            config: other.clone(),
            ..vault.clone()
        };
        assert_eq!(
            book.recovered(&[], &elsewhere, &healthy(&other), false)
                .map(|r| r.pinned),
            Err(BookError::Mismatch)
        );
    }
    // Finding it again changes nothing; finding it in the other role is refused.
    let again = found
        .book
        .recovered(&[], &vault, &healthy(&config), false)
        .unwrap();
    assert!(again.pinned);
    assert_eq!(again.book, found.book);
    let as_guardian = RecoveredVault {
        role: VaultRole::Guardian,
        ..vault
    };
    assert_eq!(
        found
            .book
            .recovered(
                &[(GuardianKey::Legacy, config.guardian)],
                &as_guardian,
                &healthy(&config),
                true
            )
            .map(|r| r.pinned),
        Err(BookError::AlreadyPaired)
    );
}

#[test]
fn the_delay_counters_are_read_only_for_a_guarded_vault() {
    let p = pairing(1, 2);
    let owner_side = pairing(3, 4);
    let (book, pin) = guarding(&PairingBook::empty(), &p.guardian, 0, 1);
    let (book, owned) = owning(&book, &owner_side.owner, 2);
    let calls = book.delay_nonce_reads(key_of(&pin)).unwrap();
    assert!(calls.iter().all(|c| c.to == pin.delay && c.data.len() == 4));
    assert_eq!(
        book.delay_nonce_reads(key_of(&owned)),
        Err(BookError::NotPaired)
    );
}

#[test]
fn a_persona_never_pairs_with_one_of_its_own_keys() {
    let own = [
        Address::repeat_byte(1),
        Address::repeat_byte(2),
        Address::repeat_byte(3),
    ];
    assert_eq!(check_not_self(&own, own[2]), Err(BookError::SelfGuarding));
    assert_eq!(check_not_self(&own, Address::repeat_byte(4)), Ok(()));
    assert_eq!(check_not_self(&[], own[0]), Ok(()));
    // An address listed twice, such as an imported key equal to a derived one, still counts.
    assert_eq!(
        check_not_self(&[own[1], own[1]], own[1]),
        Err(BookError::SelfGuarding)
    );
}

#[test]
fn a_guardian_may_rename_an_owner_on_its_own_phone_only_with_plain_text() {
    let p = pairing(1, 2);
    let book = PairingBook::empty()
        .paired(p.guardian.clone(), guardian_key(&p.guardian, 0))
        .unwrap();
    let renamed = book.renamed(&id(&p.guardian), "Mum").unwrap();
    assert_eq!(renamed.view().pairings[0].owner_name, "Mum");
    assert_eq!(
        book.renamed(&id(&p.guardian), "Mum\u{202e}"),
        Err(BookError::Mismatch)
    );
    let owner = PairingBook::empty()
        .paired(p.owner.clone(), owner_key())
        .unwrap();
    assert_eq!(
        owner.renamed(&id(&p.owner), "Me"),
        Err(BookError::WrongState)
    );
}

#[test]
fn abandoning_drops_the_owners_unchecked_pin_and_salt_but_never_a_checked_one() {
    let a = pairing(1, 2);
    let b = pairing(1, 3);
    let g = pairing(7, 8);
    let guarded = pin_of(&planned(&g.guardian, salt(6)));
    let (book, kept) = owning(&PairingBook::empty(), &a.owner, 1);
    // A guarded vault waiting for its check is the owner's to abandon, not this phone's.
    let book = book
        .paired(g.guardian.clone(), guardian_key(&g.guardian, 0))
        .unwrap()
        .provisional(&id(&g.guardian), guarded)
        .unwrap();
    let book = book.paired(b.owner.clone(), owner_key()).unwrap();
    let book = book.planned(&id(&b.owner), salt(5)).unwrap();
    let book = book
        .provisional(&id(&b.owner), pin_of(&planned(&b.owner, salt(5))))
        .unwrap();
    let abandoned = book.abandon();
    assert_eq!(pins(&abandoned), vec![kept, guarded]);
    assert_eq!(abandoned.view().pairings.len(), 2);
}

#[test]
fn forgetting_a_vault_drops_its_staged_replacement_and_nothing_else() {
    let old = pairing(1, 2);
    let new = pairing(1, 3);
    let (book, pin) = owning(&PairingBook::empty(), &old.owner, 1);
    let (book, other) = owning(&book, &pairing(1, 4).owner, 2);
    let mut replacement = pin;
    replacement.guardian = new.owner.peer;
    replacement.canceller = Address::repeat_byte(0x44);
    let book = book
        .staged(key_of(&pin), replacement, new.owner.clone(), U256::from(4))
        .unwrap();
    let forgotten = book.forget(key_of(&pin)).unwrap();
    assert!(forgotten.view().successors.is_empty());
    assert_eq!(pins(&forgotten), vec![other]);
    let forgotten_other = book.forget(key_of(&other)).unwrap();
    assert_eq!(forgotten_other.view().successors.len(), 1);
}

#[test]
fn a_transition_that_fails_leaves_the_book_as_it_was() {
    let p = pairing(1, 2);
    let (book, pin) = owning(&PairingBook::empty(), &p.owner, 1);
    let before = book.encode();
    let _ = book.forget(key_of(&pin_of(&planned(&p.owner, salt(9)))));
    let _ = book.paired(p.owner.clone(), owner_key());
    let _ = book.cosigned(key_of(&pin));
    assert_eq!(book.encode(), before);
}

mod release {
    use super::*;
    use pairing_support::NOW;
    use vigil_core::pairing::{Frame, PairError, release_request};
    use vigil_core::vault::{Operation, SafeTx, safe_tx_hash};

    fn withdrawal(safe: Address) -> SafeTx {
        SafeTx {
            chain_id: CHAIN,
            safe,
            to: Address::repeat_byte(0x77),
            value: U256::from(1_000),
            data: vec![],
            operation: Operation::Call,
            nonce: U256::from(3),
        }
    }

    fn sign(key: &Key, tx: &SafeTx) -> [u8; 65] {
        use vigil_core::pairing::PairSigner;
        key.sign(&safe_tx_hash(tx).0).unwrap()
    }

    /// The request `owner` makes for `tx` over its own pairing record.
    fn request(owner: &Pairing, tx: &SafeTx) -> Frame {
        let signature = sign(&owner.phones.main_key, tx);
        release_request(
            &owner.phones.main_key,
            &owner.owner,
            tx,
            &signature,
            NOW + 240,
        )
        .unwrap()
    }

    #[test]
    fn a_guardian_of_two_owners_answers_each_only_for_its_own_vault() {
        let a = pairing(1, 2);
        let b = pairing(3, 4);
        let (book, vault_a) = guarding(&PairingBook::empty(), &a.guardian, 0, 1);
        let (book, vault_b) = guarding(&book, &b.guardian, 1, 2);

        let ticket = book
            .verify_release_request(&request(&a, &withdrawal(vault_a.safe)), NOW)
            .unwrap();
        assert_eq!(ticket.pairing(), id(&a.guardian));
        assert_eq!(ticket.vault(), key_of(&vault_a));
        assert_eq!(ticket.request().tx, withdrawal(vault_a.safe));
        let ticket_b = book
            .verify_release_request(&request(&b, &withdrawal(vault_b.safe)), NOW)
            .unwrap();
        assert_eq!(ticket_b.pairing(), id(&b.guardian));

        // B asks for A's vault: the request is checked against A's pairing and fails.
        assert_eq!(
            book.verify_release_request(&request(&b, &withdrawal(vault_a.safe)), NOW),
            Err(PairError::BadSignature)
        );
        assert_eq!(
            book.verify_release_request(&request(&a, &withdrawal(vault_b.safe)), NOW),
            Err(PairError::BadSignature)
        );
    }

    #[test]
    fn the_answer_needs_the_key_that_guards_the_vault_while_the_ticket_holds() {
        let a = pairing(1, 2);
        let (book, vault) = guarding(&PairingBook::empty(), &a.guardian, 0, 1);
        let tx = withdrawal(vault.safe);
        let ticket = book.verify_release_request(&request(&a, &tx), NOW).unwrap();

        let reply = book
            .release_reply(&ticket, &sign(&a.phones.guardian_key, &tx), NOW)
            .unwrap();
        assert!(matches!(reply, Frame::Signature { signer, .. } if signer == vault.guardian));
        assert_eq!(
            book.release_reply(&ticket, &sign(&Key::new(9), &tx), NOW),
            Err(PairError::BadSignature)
        );
        assert_eq!(
            book.release_reply(&ticket, &sign(&a.phones.guardian_key, &tx), NOW + 241),
            Err(PairError::Expired)
        );
        let forgotten = book.forget(key_of(&vault)).unwrap();
        assert_eq!(
            forgotten.release_reply(&ticket, &sign(&a.phones.guardian_key, &tx), NOW),
            Err(PairError::NotAvailable)
        );
    }

    #[test]
    fn a_request_for_an_owned_or_unknown_vault_gets_no_ticket() {
        let a = pairing(1, 2);
        let (book, owned) = owning(&PairingBook::empty(), &a.owner, 1);
        assert_eq!(
            book.verify_release_request(&request(&a, &withdrawal(owned.safe)), NOW),
            Err(PairError::BadParams)
        );
        assert_eq!(
            PairingBook::empty().verify_release_request(&request(&a, &withdrawal(owned.safe)), NOW),
            Err(PairError::BadParams)
        );
    }
}

#[test]
fn an_owner_replacement_is_built_from_the_pin_and_a_pairing_with_the_new_guardian() {
    let old = pairing(1, 2);
    let new = pairing(1, 3);
    let (book, pin) = owning(&PairingBook::empty(), &old.owner, 1);
    let (config, guardian) = book.replacement_target(key_of(&pin), &new.owner).unwrap();
    assert_eq!(config, config_of(&pin, old.owner.params.cooldown_secs));
    assert_eq!(guardian, new.owner.peer);
    // Not to the guardian it has, from the guardian's side of a pairing, or with a pairing of
    // another owner.
    let stranger = pairing(4, 3);
    for successor in [&old.owner, &new.guardian, &stranger.owner] {
        assert_eq!(
            book.replacement_target(key_of(&pin), successor),
            Err(BookError::Mismatch)
        );
    }
    // Only for a vault this persona owns.
    let (guarded, guarded_pin) = guarding(&PairingBook::empty(), &old.guardian, 0, 1);
    assert_eq!(
        guarded.replacement_target(key_of(&guarded_pin), &new.owner),
        Err(BookError::NotPaired)
    );
}

#[test]
fn the_signing_context_carries_the_role_of_every_pin() {
    let p = pairing(1, 2);
    let other = pairing(3, 4);
    let (book, guarded) = guarding(&PairingBook::empty(), &p.guardian, 0, 1);
    let (book, owned) = owning(&book, &other.owner, 2);
    let refs = book.vault_refs();
    assert_eq!(
        refs,
        vec![
            guarded.with_role(VaultRole::Guardian),
            owned.with_role(VaultRole::Owner)
        ]
    );
}

#[test]
fn a_vault_named_without_its_delay_settings_takes_them_from_the_chain_and_must_match_it() {
    let p = pairing(1, 2);
    let (_, pin) = owning(&PairingBook::empty(), &p.owner, 1);
    let real = config_of(&pin, p.owner.params.cooldown_secs);
    let shown = healthy(&real);
    let guess = VaultConfig {
        cooldown_secs: 1,
        expiration_secs: 2,
        ..real.clone()
    };
    assert_eq!(config_from_chain(guess.clone(), &shown), Ok(real.clone()));
    let wrong = VaultConfig {
        canceller: Address::repeat_byte(0x44),
        ..guess.clone()
    };
    assert!(config_from_chain(wrong, &shown).is_err());
    assert!(
        config_from_chain(
            guess,
            &VaultSnapshot {
                results: Vec::new()
            }
        )
        .is_err()
    );
}

#[test]
fn owner_indices_name_owner_pairings_in_force_only() {
    let pairing = pairing(1, 10);
    let (book, pin) = owning(&PairingBook::empty(), &pairing.owner, 1);
    assert_eq!(book.owner_indices(), [0]);
    // A forgotten vault retires its pairing: the account no longer keys a vault.
    let book = book.forget(key_of(&pin)).unwrap();
    assert!(book.owner_indices().is_empty());
    let guardian = guarding(&PairingBook::empty(), &pairing.guardian, 0, 1).0;
    assert!(guardian.owner_indices().is_empty());
}

#[test]
fn an_owner_account_past_the_wallet_limit_is_refused() {
    let owner = pairing(1, 10).owner;
    assert_eq!(
        PairingBook::empty().paired(owner.clone(), PairKey::Account { index: 64 }),
        Err(BookError::WrongState)
    );
    assert!(
        PairingBook::empty()
            .paired(owner, PairKey::Account { index: 63 })
            .is_ok()
    );
    let found = planned(&pairing(1, 30).owner, salt(9));
    let vault = |account| RecoveredVault {
        role: VaultRole::Owner,
        account,
        config: found.clone(),
        found_at: 5,
    };
    assert_eq!(
        PairingBook::empty()
            .recovered(&[], &vault(64), &healthy(&found), true)
            .err(),
        Some(BookError::WrongState)
    );
    assert!(
        PairingBook::empty()
            .recovered(&[], &vault(63), &healthy(&found), true)
            .is_ok()
    );
}

#[test]
fn an_owned_vault_found_again_must_name_the_account_that_derives_its_owner() {
    let hardware = keys_support::TestHardware::android();
    let provisioned = keys_support::provisioned(&hardware);
    let session = vigil_core::keys::unlock(
        keys_support::PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let accounts = session.owner_account_addresses().unwrap();
    let p = pairing(1, 2);
    let mut config = planned(&p.guardian, salt(4));
    config.owner = accounts[9];
    let reads = healthy(&config);
    let vault = |account| RecoveredVault {
        role: VaultRole::Owner,
        account,
        config: config.clone(),
        found_at: 5,
    };
    let book = PairingBook::empty();
    // The account that derives the owner gets exactly what the book decides.
    assert_eq!(
        session.recovered(&book, &[], &vault(9), &reads, true),
        book.recovered(&[], &vault(9), &reads, true)
    );
    for other in [0, 8, 10, 63] {
        assert_eq!(
            session.recovered(&book, &[], &vault(other), &reads, true),
            Err(BookError::Mismatch),
            "{other}"
        );
    }
    assert_eq!(
        session.recovered(&book, &[], &vault(64), &reads, true),
        Err(BookError::WrongState)
    );
    // A guarded vault names no account of this persona, so nothing is derived for it.
    let guarded = RecoveredVault {
        role: VaultRole::Guardian,
        ..vault(9)
    };
    assert_eq!(
        session.recovered(&book, &[], &guarded, &reads, true),
        book.recovered(&[], &guarded, &reads, true)
    );
}

#[test]
fn a_guardian_pairing_waiting_for_its_plan_blocks_replacing_the_guardian_words() {
    let p = pairing(30, 130);
    let book = PairingBook::empty()
        .paired(p.guardian.clone(), guardian_key(&p.guardian, 0))
        .unwrap();
    assert!(book.uses_guardian_words());
    assert!(!book.abandon().uses_guardian_words());
}

#[test]
fn a_forgotten_guarded_vault_with_a_reserve_blocks_replacing_the_guardian_words() {
    let p = pairing(31, 131);
    let (book, pin) = guarding(&PairingBook::empty(), &p.guardian, 1, 1);
    let book = book.forget(key_of(&pin)).unwrap();
    assert!(book.uses_guardian_words());
}

#[test]
fn an_owner_pairing_never_blocks_replacing_the_guardian_words() {
    let p = pairing(32, 132);
    let (book, pin) = owning(&PairingBook::empty(), &p.owner, 1);
    assert!(!book.uses_guardian_words());
    assert!(!book.forget(key_of(&pin)).unwrap().uses_guardian_words());
}

#[test]
fn a_legacy_guardian_pairing_does_not_block_replacing_the_guardian_words() {
    let p = pairing(33, 133);
    let config = planned(&p.guardian, salt(1));
    let vault = RecoveredVault {
        role: VaultRole::Guardian,
        account: 0,
        config: config.clone(),
        found_at: 5,
    };
    let legacy = [(GuardianKey::Legacy, config.guardian)];
    let book = PairingBook::empty()
        .recovered(&legacy, &vault, &healthy(&config), true)
        .unwrap()
        .book;
    assert!(!book.uses_guardian_words());
    let forgotten = book.forget(key_of(&pin_of(&config))).unwrap();
    assert!(!forgotten.uses_guardian_words());

    // One key from the guardian words beside it is enough to block.
    let tree = pairing(34, 134);
    let both = book
        .paired(tree.guardian.clone(), guardian_key(&tree.guardian, 0))
        .unwrap();
    assert!(both.uses_guardian_words());
}
