#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! The frame that hands a vault to the guardian that replaced the old one: signed over the pairing
//! it belongs to, so nobody can put another vault in front of the new guardian.

mod pairing_support;

use alloy_primitives::Address;
use pairing_support::*;
use vigil_core::pairing::{
    Frame, PairError, PairedRecord, VaultMove, move_frame, plan_frame, vault_code_frame,
    verify_move, verify_plan,
};

const SAFE: Address = Address::repeat_byte(0x21);
const DELAY: Address = Address::repeat_byte(0x22);
const CANCELLER: Address = Address::repeat_byte(0x23);

fn paired(main_seed: u8, guardian_seed: u8) -> (Phones, PairedRecord, PairedRecord) {
    let mut pair = phones(main_seed, guardian_seed);
    run(&mut pair, untouched).unwrap();
    let (main, guardian) = confirm_both(&mut pair);
    (pair, main, guardian)
}

fn moved(frame: &Frame) -> VaultMove {
    match frame {
        Frame::VaultMove { moved, .. } => *moved,
        other => panic!("not a move: {other:?}"),
    }
}

#[test]
fn the_guardian_accepts_the_vault_its_paired_main_phone_signed() {
    let (pair, main, guardian) = paired(1, 2);
    let frame = move_frame(&pair.main_key, &main, SAFE, DELAY, CANCELLER).unwrap();
    let taken = verify_move(&guardian, &over_the_wire(&frame)).unwrap();
    assert_eq!(taken.safe, SAFE);
    assert_eq!(taken.delay, DELAY);
    assert_eq!(taken.canceller, CANCELLER);
    assert_eq!(taken.owner, main.own);
    assert_eq!(taken.guardian, main.peer);
    assert_eq!(taken.chain_id, PARAMS.chain_id);
}

#[test]
fn the_main_phone_builds_the_move_from_its_own_record() {
    let (pair, main, _) = paired(1, 2);
    let built = moved(&move_frame(&pair.main_key, &main, SAFE, DELAY, CANCELLER).unwrap());
    assert_eq!(built.owner, main.own);
    assert_eq!(built.guardian, main.peer);
    assert_eq!(built.chain_id, main.params.chain_id);
}

#[test]
fn a_move_with_any_field_changed_is_refused() {
    let (pair, main, guardian) = paired(1, 2);
    let Frame::VaultMove { moved, signature } =
        move_frame(&pair.main_key, &main, SAFE, DELAY, CANCELLER).unwrap()
    else {
        panic!("not a move");
    };
    let other = Address::repeat_byte(0x77);
    for changed in [
        VaultMove {
            safe: other,
            ..moved
        },
        VaultMove {
            delay: other,
            ..moved
        },
        VaultMove {
            canceller: other,
            ..moved
        },
        VaultMove {
            owner: other,
            ..moved
        },
        VaultMove {
            guardian: other,
            ..moved
        },
        VaultMove {
            chain_id: 1,
            ..moved
        },
    ] {
        let tampered = Frame::VaultMove {
            moved: changed,
            signature,
        };
        assert_eq!(
            verify_move(&guardian, &over_the_wire(&tampered)),
            Err(PairError::BadSignature)
        );
    }
}

#[test]
fn a_move_from_an_earlier_pairing_of_the_same_phones_is_refused() {
    let (old_pair, old_main, _) = paired(1, 2);
    let (_, _, new_guardian) = paired(1, 2);
    let frame = move_frame(&old_pair.main_key, &old_main, SAFE, DELAY, CANCELLER).unwrap();
    assert_eq!(
        verify_move(&new_guardian, &over_the_wire(&frame)),
        Err(PairError::BadSignature)
    );
}

#[test]
fn a_move_that_names_another_guardian_is_refused_even_with_a_genuine_signature() {
    let (pair, main, guardian) = paired(1, 2);
    let stranger = Address::repeat_byte(0x5a);
    let forged = PairedRecord {
        peer: stranger,
        ..main.clone()
    };
    let frame = move_frame(&pair.main_key, &forged, SAFE, DELAY, CANCELLER).unwrap();
    assert_eq!(
        verify_move(&guardian, &over_the_wire(&frame)),
        Err(PairError::BadParams)
    );
}

#[test]
fn a_plan_is_not_a_move_and_a_move_is_not_a_plan() {
    let (pair, main, guardian) = paired(1, 2);
    let plan = plan_frame(&pair.main_key, &main, &[7; 32]).unwrap();
    assert_eq!(
        verify_move(&guardian, &over_the_wire(&plan)),
        Err(PairError::BadFrame)
    );
    let moving = move_frame(&pair.main_key, &main, SAFE, DELAY, CANCELLER).unwrap();
    assert_eq!(
        verify_plan(&guardian, &over_the_wire(&moving)),
        Err(PairError::BadFrame)
    );
}

#[test]
fn only_a_main_phone_signs_and_only_a_guardian_reads_a_move() {
    let (pair, main, guardian) = paired(1, 2);
    assert_eq!(
        move_frame(&pair.guardian_key, &guardian, SAFE, DELAY, CANCELLER),
        Err(PairError::NotAvailable)
    );
    let frame = move_frame(&pair.main_key, &main, SAFE, DELAY, CANCELLER).unwrap();
    assert_eq!(
        verify_move(&main, &over_the_wire(&frame)),
        Err(PairError::NotAvailable)
    );
}

#[test]
fn a_key_that_is_not_the_account_of_the_pairing_signs_nothing() {
    let (pair, main, _) = paired(1, 2);
    assert_eq!(
        move_frame(&pair.guardian_key, &main, SAFE, DELAY, CANCELLER),
        Err(PairError::NotAvailable)
    );
}

#[test]
fn a_guardian_vault_code_names_its_vault_and_never_passes_as_a_move() {
    let (pair, main, guardian) = paired(1, 2);
    let identity = moved(&move_frame(&pair.main_key, &main, SAFE, DELAY, CANCELLER).unwrap());
    let code = vault_code_frame(&pair.guardian_key, &guardian, identity).unwrap();
    assert_eq!(moved(&over_the_wire(&code)), identity);
    assert_eq!(
        verify_move(&guardian, &over_the_wire(&code)),
        Err(PairError::BadSignature)
    );
    // Only the guardian's own key, on its own record.
    assert_eq!(
        vault_code_frame(&pair.main_key, &guardian, identity),
        Err(PairError::NotAvailable)
    );
    assert_eq!(
        vault_code_frame(&pair.main_key, &main, identity),
        Err(PairError::NotAvailable)
    );
    // Only for a vault between the two ends of the pairing, on its network.
    let mut other_owner = identity;
    other_owner.owner = Address::repeat_byte(0x09);
    let mut other_guardian = identity;
    other_guardian.guardian = Address::repeat_byte(0x09);
    let mut other_chain = identity;
    other_chain.chain_id += 1;
    for wrong in [other_owner, other_guardian, other_chain] {
        assert_eq!(
            vault_code_frame(&pair.guardian_key, &guardian, wrong),
            Err(PairError::BadParams)
        );
    }
}
