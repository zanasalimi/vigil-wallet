#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The pairing handshake: what an honest pair ends up with, and every way a dishonest or
//! confused one is stopped.

mod pairing_support;

use pairing_support::*;
use vigil_core::pairing::{Frame, PAIRING_TIMEOUT_SECS, PairError, PairParams, PairRole, Pairing};

#[test]
fn an_honest_pair_shows_the_same_six_digits() {
    let mut pair = phones(1, 2);
    let (main_code, guardian_code) = run(&mut pair, untouched).unwrap();
    assert_eq!(main_code, guardian_code);
    assert_eq!(main_code.len(), 6);
    assert!(main_code.bytes().all(|b| b.is_ascii_digit()));
}

#[test]
fn each_side_ends_with_the_other_account_and_the_agreed_parameters() {
    let mut pair = phones(1, 2);
    run(&mut pair, untouched).unwrap();
    let (main, guardian) = confirm_both(&mut pair);
    assert_eq!(main.role, PairRole::Main);
    assert_eq!(guardian.role, PairRole::Guardian);
    assert_eq!(main.own, guardian.peer);
    assert_eq!(main.peer, guardian.own);
    assert_ne!(main.own, main.peer);
    assert_eq!(main.peer_label, GUARDIAN_LABEL);
    assert_eq!(guardian.peer_label, MAIN_LABEL);
    assert_eq!(main.params, PARAMS);
    assert_eq!(guardian.params, PARAMS);
    assert_eq!(main.created_at, NOW);
    assert_eq!(main.owner_name, OWNER_NAME);
    assert_eq!(guardian.owner_name, OWNER_NAME);
}

#[test]
fn the_code_is_different_every_time_even_for_the_same_phones() {
    let codes: Vec<String> = (0..4)
        .map(|_| run(&mut phones(1, 2), untouched).unwrap().0)
        .collect();
    assert!(codes.iter().any(|code| *code != codes[0]), "{codes:?}");
}

#[test]
fn a_frame_can_be_asked_for_again_and_is_the_same() {
    let mut pair = phones(1, 2);
    let first = pair.main.frame(&pair.main_key, NOW).unwrap();
    assert_eq!(pair.main.frame(&pair.main_key, NOW + 5).unwrap(), first);
}

#[test]
fn the_guardian_shows_nothing_before_it_has_scanned_the_commit() {
    let mut pair = phones(1, 2);
    assert_eq!(
        pair.guardian.frame(&pair.guardian_key, NOW).err(),
        Some(PairError::WrongOrder)
    );
    assert_eq!(
        pair.guardian.frame(&pair.guardian_key, NOW).err(),
        Some(PairError::Failed)
    );
}

#[test]
fn there_is_no_code_before_the_other_phone_has_been_checked() {
    let mut pair = phones(1, 2);
    assert_eq!(pair.main.code(NOW).err(), Some(PairError::WrongOrder));
    let mut pair = phones(1, 2);
    let commit = pair.main.frame(&pair.main_key, NOW).unwrap();
    pair.guardian.accept(commit, NOW).unwrap();
    assert_eq!(pair.guardian.code(NOW).err(), Some(PairError::WrongOrder));
}

#[test]
fn frames_out_of_order_end_the_session() {
    let mut pair = phones(1, 2);
    let commit = pair.main.frame(&pair.main_key, NOW).unwrap();
    // The main phone does not take its own commit, or a reveal, as the guardian's answer.
    assert_eq!(
        pair.main.accept(commit.clone(), NOW).err(),
        Some(PairError::WrongOrder)
    );
    assert_eq!(
        pair.main.frame(&pair.main_key, NOW).err(),
        Some(PairError::Failed)
    );
    // A guardian does not take a reveal before it has a commit.
    let mut other = phones(1, 2);
    run(&mut other, untouched).unwrap();
    let reveal = other.main.frame(&other.main_key, NOW).unwrap();
    let mut fresh = phones(1, 2);
    assert_eq!(
        fresh.guardian.accept(reveal, NOW).err(),
        Some(PairError::WrongOrder)
    );
    // A guardian does not take the commit twice.
    let mut twice = phones(1, 2);
    twice.guardian.accept(commit.clone(), NOW).unwrap();
    assert_eq!(
        twice.guardian.accept(commit, NOW).err(),
        Some(PairError::WrongOrder)
    );
}

#[test]
fn a_second_reveal_or_a_second_answer_is_refused() {
    let mut pair = phones(1, 2);
    run(&mut pair, untouched).unwrap();
    let reveal = pair.main.frame(&pair.main_key, NOW).unwrap();
    assert_eq!(
        pair.guardian.accept(reveal, NOW).err(),
        Some(PairError::WrongOrder)
    );
    let mut again = phones(1, 2);
    let commit = again.main.frame(&again.main_key, NOW).unwrap();
    again.guardian.accept(commit, NOW).unwrap();
    let answer = again.guardian.frame(&again.guardian_key, NOW).unwrap();
    again.main.accept(answer.clone(), NOW).unwrap();
    assert_eq!(
        again.main.accept(answer, NOW).err(),
        Some(PairError::WrongOrder)
    );
}

#[test]
fn a_pairing_lasts_five_minutes_and_not_a_second_more() {
    let mut pair = phones(1, 2);
    let commit = pair.main.frame(&pair.main_key, NOW).unwrap();
    pair.guardian
        .accept(commit.clone(), NOW + PAIRING_TIMEOUT_SECS)
        .unwrap();
    let mut late = phones(1, 2);
    assert_eq!(
        late.guardian
            .accept(commit, NOW + PAIRING_TIMEOUT_SECS + 1)
            .err(),
        Some(PairError::Expired)
    );
    assert_eq!(
        late.guardian.code(NOW).err(),
        Some(PairError::Failed),
        "a late frame ends the session for good"
    );
}

#[test]
fn a_code_confirmed_too_late_gives_no_record() {
    let mut pair = phones(1, 2);
    run(&mut pair, untouched).unwrap();
    assert_eq!(
        pair.main
            .confirm(true, NOW + PAIRING_TIMEOUT_SECS + 1)
            .err(),
        Some(PairError::Expired)
    );
}

#[test]
fn saying_the_codes_differ_discards_the_pairing() {
    let mut pair = phones(1, 2);
    run(&mut pair, untouched).unwrap();
    assert_eq!(pair.main.confirm(false, NOW).unwrap(), None);
    assert_eq!(pair.main.confirm(true, NOW).err(), Some(PairError::Failed));
    assert_eq!(pair.main.code(NOW).err(), Some(PairError::Failed));
}

#[test]
fn a_record_is_given_once() {
    let mut pair = phones(1, 2);
    run(&mut pair, untouched).unwrap();
    assert!(pair.main.confirm(true, NOW).unwrap().is_some());
    assert_eq!(
        pair.main.confirm(true, NOW).err(),
        Some(PairError::WrongOrder),
        "a finished session has no code left to confirm"
    );
}

#[test]
fn a_phone_cannot_pair_with_itself() {
    let mut pair = phones(1, 1);
    let error = run(&mut pair, untouched).unwrap_err();
    assert!(error.contains("SameKey"), "{error}");
}

#[test]
fn an_answer_from_another_session_is_refused() {
    let mut first = phones(1, 2);
    let commit = first.main.frame(&first.main_key, NOW).unwrap();
    first.guardian.accept(commit, NOW).unwrap();
    let old_answer = first.guardian.frame(&first.guardian_key, NOW).unwrap();
    // The same two phones pair again: the old answer signs the old commit.
    let mut second = phones(1, 2);
    second.main.frame(&second.main_key, NOW).unwrap();
    assert_eq!(
        second.main.accept(old_answer, NOW).err(),
        Some(PairError::BadSignature)
    );
}

#[test]
fn a_reveal_from_another_session_does_not_match_the_commit() {
    let mut first = phones(1, 2);
    let commit = first.main.frame(&first.main_key, NOW).unwrap();
    let mut second = phones(1, 2);
    run(&mut second, untouched).unwrap();
    let foreign_reveal = second.main.frame(&second.main_key, NOW).unwrap();
    first.guardian.accept(commit, NOW).unwrap();
    assert_eq!(
        first.guardian.accept(foreign_reveal, NOW).err(),
        Some(PairError::CommitMismatch)
    );
}

#[test]
fn a_reveal_with_other_parameters_does_not_match_the_commit() {
    let mut pair = phones(1, 2);
    let commit = pair.main.frame(&pair.main_key, NOW).unwrap();
    pair.guardian.accept(commit, NOW).unwrap();
    let answer = pair.guardian.frame(&pair.guardian_key, NOW).unwrap();
    pair.main.accept(answer, NOW).unwrap();
    let Frame::PairReveal {
        pubkey,
        nonce,
        label,
        owner_name,
        signature,
        ..
    } = pair.main.frame(&pair.main_key, NOW).unwrap()
    else {
        panic!("expected the reveal");
    };
    let shorter = PairParams {
        cooldown_secs: 86_400,
        ..PARAMS
    };
    let altered = Frame::PairReveal {
        pubkey,
        nonce,
        label,
        owner_name,
        params: shorter,
        signature,
    };
    assert_eq!(
        pair.guardian.accept(altered, NOW).err(),
        Some(PairError::CommitMismatch)
    );
}

#[test]
fn an_answer_signed_by_another_key_is_refused() {
    let mut pair = phones(1, 2);
    let commit = pair.main.frame(&pair.main_key, NOW).unwrap();
    pair.guardian.accept(commit, NOW).unwrap();
    let Frame::PairGuardian {
        pubkey,
        nonce,
        label,
        ..
    } = pair.guardian.frame(&pair.guardian_key, NOW).unwrap()
    else {
        panic!("expected the answer");
    };
    // A phone that claims a key it does not hold cannot sign for it.
    let forger = Key::new(9);
    let mut impostor = Pairing::begin_guardian(&forger, GUARDIAN_LABEL, NOW).unwrap();
    let mut scanned = phones(1, 2);
    let commit = scanned.main.frame(&scanned.main_key, NOW).unwrap();
    impostor.accept(commit, NOW).unwrap();
    let Frame::PairGuardian { signature, .. } = impostor.frame(&forger, NOW).unwrap() else {
        panic!("expected the answer");
    };
    let claimed = Frame::PairGuardian {
        pubkey,
        nonce,
        label,
        signature,
    };
    assert_eq!(
        pair.main.accept(claimed, NOW).err(),
        Some(PairError::BadSignature)
    );
}

#[test]
fn a_signature_written_with_a_high_s_is_refused() {
    let mut pair = phones(1, 2);
    let commit = pair.main.frame(&pair.main_key, NOW).unwrap();
    pair.guardian.accept(commit, NOW).unwrap();
    let Frame::PairGuardian {
        pubkey,
        nonce,
        label,
        signature,
    } = pair.guardian.frame(&pair.guardian_key, NOW).unwrap()
    else {
        panic!("expected the answer");
    };
    let rewritten = Frame::PairGuardian {
        pubkey,
        nonce,
        label,
        signature: with_high_s(signature),
    };
    assert_eq!(
        pair.main.accept(rewritten, NOW).err(),
        Some(PairError::BadSignature)
    );
}

#[test]
fn labels_must_be_plain_text() {
    let key = Key::new(1);
    let too_long = "x".repeat(25);
    for label in [
        "",
        " padded ",
        too_long.as_str(),
        "tab\there",
        "line\nbreak",
        "evil\u{202e}name",
        "zero\u{200b}width",
        "\u{feff}bom",
    ] {
        assert_eq!(
            Pairing::begin_main(&key, label, OWNER_NAME, PARAMS, NOW).err(),
            Some(PairError::BadLabel),
            "{label:?}"
        );
        assert_eq!(
            Pairing::begin_guardian(&key, label, NOW).err(),
            Some(PairError::BadLabel),
            "{label:?}"
        );
    }
    assert!(Pairing::begin_main(&key, &"x".repeat(24), OWNER_NAME, PARAMS, NOW).is_ok());
    assert!(Pairing::begin_main(&key, "Telefon-e Zana", OWNER_NAME, PARAMS, NOW).is_ok());
}

#[test]
fn the_vault_rules_bound_what_can_be_agreed() {
    let key = Key::new(1);
    for params in [
        PairParams {
            chain_id: 1,
            ..PARAMS
        },
        PairParams {
            cooldown_secs: 0,
            ..PARAMS
        },
        PairParams {
            cooldown_secs: 3_600,
            ..PARAMS
        },
        PairParams {
            expiration_secs: 0,
            ..PARAMS
        },
        PairParams {
            expiration_secs: 86_400,
            ..PARAMS
        },
    ] {
        assert_eq!(
            Pairing::begin_main(&key, MAIN_LABEL, OWNER_NAME, params, NOW).err(),
            Some(PairError::BadParams),
            "{params:?}"
        );
    }
    for cooldown_secs in [86_400, 172_800] {
        let params = PairParams {
            cooldown_secs,
            ..PARAMS
        };
        assert!(Pairing::begin_main(&key, MAIN_LABEL, OWNER_NAME, params, NOW).is_ok());
    }
}

#[test]
fn a_session_discarded_by_one_error_stays_discarded() {
    let mut pair = phones(1, 2);
    let commit = pair.main.frame(&pair.main_key, NOW).unwrap();
    pair.guardian.accept(commit.clone(), NOW).unwrap();
    assert!(pair.guardian.accept(commit, NOW).is_err());
    assert_eq!(
        pair.guardian.frame(&pair.guardian_key, NOW).err(),
        Some(PairError::Failed)
    );
}

#[test]
fn a_frame_is_signed_only_by_the_account_that_began_the_pairing() {
    let mut pair = phones(1, 2);
    assert_eq!(
        pair.main.frame(&Key::new(3), NOW).err(),
        Some(PairError::NotAvailable)
    );
}

#[test]
fn a_reveal_with_another_owner_name_does_not_match_the_commit() {
    let mut pair = phones(1, 2);
    let commit = pair.main.frame(&pair.main_key, NOW).unwrap();
    pair.guardian.accept(commit, NOW).unwrap();
    let answer = pair.guardian.frame(&pair.guardian_key, NOW).unwrap();
    pair.main.accept(answer, NOW).unwrap();
    let Frame::PairReveal {
        pubkey,
        nonce,
        label,
        params,
        signature,
        ..
    } = pair.main.frame(&pair.main_key, NOW).unwrap()
    else {
        panic!("expected the reveal");
    };
    let renamed = Frame::PairReveal {
        pubkey,
        nonce,
        label,
        owner_name: "Your bank".to_owned(),
        params,
        signature,
    };
    assert_eq!(
        pair.guardian.accept(renamed, NOW).err(),
        Some(PairError::CommitMismatch)
    );
}

#[test]
fn the_owner_name_is_part_of_the_code_both_users_compare() {
    let mut named = phones(1, 2);
    let mut other = phones(1, 2);
    other.main =
        Pairing::begin_main(&other.main_key, MAIN_LABEL, "Someone else", PARAMS, NOW).unwrap();
    // Same keys and labels, different names: the codes must still agree on each pair.
    let (a, b) = run(&mut named, untouched).unwrap();
    let (c, d) = run(&mut other, untouched).unwrap();
    assert_eq!(a, b);
    assert_eq!(c, d);
    assert_eq!(confirm_both(&mut other).1.owner_name, "Someone else");
}

#[test]
fn an_owner_may_leave_the_name_empty() {
    let key = Key::new(1);
    assert!(Pairing::begin_main(&key, MAIN_LABEL, "", PARAMS, NOW).is_ok());
}

#[test]
fn owner_names_are_plain_normalised_text_of_at_most_32_characters() {
    let key = Key::new(1);
    let long = "a".repeat(33);
    let decomposed = "Ame\u{301}lie";
    for name in [
        long.as_str(),
        " Ana",
        "Ana ",
        "Ana\u{202e}",
        "An\u{200b}a",
        "line\nbreak",
        decomposed,
        "\u{2800}",
    ] {
        assert_eq!(
            Pairing::begin_main(&key, MAIN_LABEL, name, PARAMS, NOW).err(),
            Some(PairError::BadName),
            "{name:?}"
        );
    }
    // A combining mark with no precomposed form counts with the letter it sits on.
    let underlined = "a\u{332}".repeat(32);
    assert!(Pairing::begin_main(&key, MAIN_LABEL, &underlined, PARAMS, NOW).is_ok());
    assert!(Pairing::begin_main(&key, MAIN_LABEL, &"a".repeat(32), PARAMS, NOW).is_ok());
    assert!(Pairing::begin_main(&key, MAIN_LABEL, "Am\u{e9}lie", PARAMS, NOW).is_ok());
    assert!(
        Pairing::begin_main(
            &key,
            MAIN_LABEL,
            "\u{0632}\u{0627}\u{0646}\u{0627}",
            PARAMS,
            NOW
        )
        .is_ok()
    );
}
