#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! Attacks on the vault plan and on the labels a pairing shows, beyond the honest exchange.

mod pairing_support;

use alloy_primitives::Address;
use pairing_support::*;
use vigil_core::pairing::{PairError, PairedRecord, Pairing, plan_frame, verify_plan};

const SALT: [u8; 32] = [7; 32];

fn paired() -> (Phones, PairedRecord, PairedRecord) {
    let mut pair = phones(1, 2);
    run(&mut pair, untouched).unwrap();
    let (main, guardian) = confirm_both(&mut pair);
    (pair, main, guardian)
}

/// The main phone's key signs a plan for a vault that names someone else as guardian. Its
/// signature over the right transcript is genuine, so only a comparison with the guardian's own
/// record can tell. The core hands the parameters back as if they described this guardian's
/// vault, leaving the one check that matters to each platform's native code.
#[test]
fn a_plan_naming_another_guardian_is_refused_by_the_core() {
    let (pair, main, guardian) = paired();
    let stranger = Address::repeat_byte(0x5a);
    let forged_record = PairedRecord {
        peer: stranger,
        ..main.clone()
    };
    let frame = plan_frame(&pair.main_key, &forged_record, &SALT).unwrap();
    let verdict = verify_plan(&guardian, &over_the_wire(&frame));
    assert!(
        verdict.is_err(),
        "the guardian accepted a plan whose guardian is {stranger}, not itself: {verdict:?}"
    );
}

/// The same, with the network and the waiting time changed from what both users agreed on.
#[test]
fn a_plan_with_settings_other_than_the_agreed_ones_is_refused_by_the_core() {
    let (pair, main, guardian) = paired();
    let mut forged_record = main.clone();
    forged_record.params.cooldown_secs = 86_400;
    assert_ne!(
        forged_record.params.cooldown_secs,
        guardian.params.cooldown_secs
    );
    let frame = plan_frame(&pair.main_key, &forged_record, &SALT).unwrap();
    let verdict = verify_plan(&guardian, &over_the_wire(&frame));
    assert!(
        verdict.is_err(),
        "the guardian accepted a 24 hour plan after agreeing on 48 hours: {verdict:?}"
    );
}

/// Characters that render as nothing or as blank space let a label pass as plain text while
/// reading differently from what the bytes say. Tag characters and fillers are invisible on
/// both platforms.
#[test]
fn labels_with_invisible_characters_are_refused() {
    let accepted: Vec<&str> = [
        "Pixel\u{E0041}8", // tag latin capital A
        "Pixel\u{3164}8",  // hangul filler
        "Pixel\u{FE0F}8",  // variation selector
        "Pixel\u{034F}8",  // combining grapheme joiner
        "Pixel\u{2800}8",  // braille blank
        "Pixel\u{115F}8",  // hangul choseong filler
    ]
    .into_iter()
    .filter(|label| {
        !matches!(
            Pairing::begin_guardian(&Key::new(3), label, NOW),
            Err(PairError::BadLabel)
        )
    })
    .collect();
    assert!(accepted.is_empty(), "labels accepted: {accepted:?}");
}
