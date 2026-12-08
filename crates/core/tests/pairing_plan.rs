#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! The vault plan the main phone hands the guardian: signed over the pairing it belongs to, so
//! nobody can put another vault, or an old plan with a fresh salt, in front of the guardian.

mod pairing_support;

use alloy_primitives::Address;
use pairing_support::*;
use vigil_core::pairing::{Frame, PairError, PairRole, PairedRecord, plan_frame, verify_plan};
use vigil_core::vault::VaultParams;

const SALT: [u8; 32] = [7; 32];

fn paired(main_seed: u8, guardian_seed: u8) -> (Phones, PairedRecord, PairedRecord) {
    let mut pair = phones(main_seed, guardian_seed);
    run(&mut pair, untouched).unwrap();
    let (main, guardian) = confirm_both(&mut pair);
    (pair, main, guardian)
}

fn plan_params(frame: &Frame) -> VaultParams {
    match frame {
        Frame::VaultPlan { params, .. } => params.clone(),
        other => panic!("not a plan: {other:?}"),
    }
}

#[test]
fn both_phones_end_with_the_same_transcript() {
    let (_, main, guardian) = paired(1, 2);
    assert_eq!(main.transcript, guardian.transcript);
    assert_ne!(main.transcript, [0; 32]);
}

#[test]
fn two_pairings_of_the_same_phones_have_different_transcripts() {
    let (_, first, _) = paired(1, 2);
    let (_, second, _) = paired(1, 2);
    assert_ne!(first.transcript, second.transcript);
}

#[test]
fn the_guardian_accepts_the_plan_its_paired_main_phone_signed() {
    let (pair, main, guardian) = paired(1, 2);
    let frame = plan_frame(&pair.main_key, &main, &SALT).unwrap();
    let params = verify_plan(&guardian, &over_the_wire(&frame)).unwrap();
    assert_eq!(params.owner, main.own);
    assert_eq!(params.guardian, main.peer);
    assert_eq!(params.chain_id, PARAMS.chain_id);
    assert_eq!(params.cooldown_secs, PARAMS.cooldown_secs);
    assert_eq!(params.salt, SALT.to_vec());
}

#[test]
fn the_main_phone_builds_the_plan_from_its_own_record_and_only_the_salt_is_chosen() {
    let (pair, main, _) = paired(1, 2);
    let params = plan_params(&plan_frame(&pair.main_key, &main, &SALT).unwrap());
    assert_eq!(params.owner, main.own);
    assert_eq!(params.guardian, main.peer);
    assert_eq!(params.cooldown_secs, main.params.cooldown_secs);
}

#[test]
fn a_captured_plan_with_a_fresh_salt_is_refused() {
    let (pair, main, guardian) = paired(1, 2);
    let Frame::VaultPlan {
        mut params,
        signature,
    } = plan_frame(&pair.main_key, &main, &SALT).unwrap()
    else {
        panic!("not a plan");
    };
    params.salt = vec![9; 32];
    let replayed = Frame::VaultPlan { params, signature };
    assert_eq!(
        verify_plan(&guardian, &over_the_wire(&replayed)),
        Err(PairError::BadSignature)
    );
}

#[test]
fn a_plan_from_an_earlier_pairing_of_the_same_phones_is_refused() {
    let (old_pair, old_main, _) = paired(1, 2);
    let (_, _, new_guardian) = paired(1, 2);
    let frame = plan_frame(&old_pair.main_key, &old_main, &SALT).unwrap();
    assert_eq!(
        verify_plan(&new_guardian, &over_the_wire(&frame)),
        Err(PairError::BadSignature)
    );
}

#[test]
fn a_plan_with_another_owner_guardian_chain_or_delay_is_refused() {
    let (pair, main, guardian) = paired(1, 2);
    let Frame::VaultPlan { params, signature } = plan_frame(&pair.main_key, &main, &SALT).unwrap()
    else {
        panic!("not a plan");
    };
    let other = Address::repeat_byte(0x11);
    let tampered = [
        VaultParams {
            owner: other,
            ..params.clone()
        },
        VaultParams {
            guardian: other,
            ..params.clone()
        },
        VaultParams {
            chain_id: 1,
            ..params.clone()
        },
        VaultParams {
            cooldown_secs: 86_400,
            ..params
        },
    ];
    for params in tampered {
        let frame = Frame::VaultPlan { params, signature };
        assert_eq!(verify_plan(&guardian, &frame), Err(PairError::BadSignature));
    }
}

#[test]
fn a_plan_signed_by_any_other_key_is_refused() {
    let (_, main, guardian) = paired(1, 2);
    let stranger = Key::new(9);
    let frame = plan_frame(&stranger, &main, &SALT);
    // The signer must be this pairing's account, so a stranger cannot even produce one.
    assert_eq!(frame, Err(PairError::NotAvailable));
    // And a plan the stranger signed over the right fields does not verify.
    let mut forged = main.clone();
    forged.own = vigil_core_address(&stranger);
    let Ok(frame) = plan_frame(&stranger, &forged, &SALT) else {
        panic!("a signer for its own record builds a plan");
    };
    assert_eq!(verify_plan(&guardian, &frame), Err(PairError::BadSignature));
}

#[test]
fn only_the_main_phone_signs_and_only_the_guardian_verifies() {
    let (pair, main, guardian) = paired(1, 2);
    assert_eq!(
        plan_frame(&pair.guardian_key, &guardian, &SALT),
        Err(PairError::NotAvailable)
    );
    let frame = plan_frame(&pair.main_key, &main, &SALT).unwrap();
    assert_eq!(verify_plan(&main, &frame), Err(PairError::NotAvailable));
    assert_eq!(main.role, PairRole::Main);
}

#[test]
fn something_that_is_not_a_plan_is_refused() {
    let (_, _, guardian) = paired(1, 2);
    let commit = Frame::PairCommit { commit: [3; 32] };
    assert_eq!(verify_plan(&guardian, &commit), Err(PairError::BadFrame));
}

#[test]
fn a_salt_of_the_wrong_length_is_refused() {
    let (pair, main, _) = paired(1, 2);
    assert_eq!(
        plan_frame(&pair.main_key, &main, &[1; 31]),
        Err(PairError::BadParams)
    );
}

fn vigil_core_address(key: &Key) -> Address {
    use vigil_core::pairing::PairSigner;
    let point = k256::ecdsa::VerifyingKey::from_sec1_bytes(&key.public_key().unwrap()).unwrap();
    let uncompressed = point.to_sec1_point(false);
    Address::from_word(alloy_primitives::keccak256(&uncompressed.as_bytes()[1..]))
}
