#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! Properties of the handshake and of the frame format over random keys, labels and bytes.

mod pairing_support;

use pairing_support::*;
use proptest::prelude::*;
use vigil_core::pairing::{
    Frame, PairError, PairParams, PairSigner, Pairing, frame_decode, frame_encode,
};

const ALPHABET: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn label() -> impl Strategy<Value = String> {
    "[A-Za-z0-9][A-Za-z0-9 ']{0,21}[A-Za-z0-9]"
}

fn params() -> impl Strategy<Value = PairParams> {
    (
        prop_oneof![Just(84_532u64), Just(8_453u64)],
        prop_oneof![Just(86_400u32), Just(172_800u32)],
    )
        .prop_map(|(chain_id, cooldown_secs)| PairParams {
            chain_id,
            cooldown_secs,
            expiration_secs: 604_800,
        })
}

fn seeds() -> impl Strategy<Value = (u8, u8)> {
    (1u8..=255, 1u8..=255).prop_filter("two different phones", |(a, b)| a != b)
}

fn pair_of(seeds: (u8, u8), main_label: &str, guardian_label: &str, params: PairParams) -> Phones {
    let (main_key, guardian_key) = (Key::new(seeds.0), Key::new(seeds.1));
    let main = Pairing::begin_main(&main_key, main_label, OWNER_NAME, params, NOW).unwrap();
    let guardian = Pairing::begin_guardian(&guardian_key, guardian_label, NOW).unwrap();
    Phones {
        main_key,
        guardian_key,
        main,
        guardian,
    }
}

/// A different character of the same alphabet.
fn swap_char(original: char, pick: usize) -> char {
    let candidates: Vec<char> = ALPHABET.chars().filter(|c| *c != original).collect();
    candidates[pick % candidates.len()]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(48))]

    #[test]
    fn an_honest_pair_always_agrees(
        seeds in seeds(), main_label in label(), guardian_label in label(), params in params(),
    ) {
        let mut pair = pair_of(seeds, &main_label, &guardian_label, params);
        let (main_code, guardian_code) = run(&mut pair, untouched).unwrap();
        prop_assert_eq!(&main_code, &guardian_code);
        let (main, guardian) = confirm_both(&mut pair);
        prop_assert_eq!(main.params, params);
        prop_assert_eq!(guardian.params, params);
        prop_assert_eq!(main.own, guardian.peer);
        prop_assert_eq!(main.peer, guardian.own);
        prop_assert_eq!(main.peer_label, guardian_label);
        prop_assert_eq!(guardian.peer_label, main_label);
    }

    #[test]
    fn any_single_character_changed_in_any_frame_stops_the_pairing(
        seeds in seeds(), frame_index in 0usize..3, part_index in 0usize..4,
        position in 0usize..1_000, pick in 0usize..64,
    ) {
        let mut pair = pair_of(seeds, MAIN_LABEL, GUARDIAN_LABEL, PARAMS);
        let outcome = run(&mut pair, |index, mut parts| {
            if index == frame_index {
                let at = part_index % parts.len();
                let mut chars: Vec<char> = parts[at].chars().collect();
                let target = position % chars.len();
                chars[target] = swap_char(chars[target], pick);
                parts[at] = chars.into_iter().collect();
            }
            parts
        });
        prop_assert!(outcome.is_err(), "frame {frame_index} part {part_index} char {position}");
    }

    #[test]
    fn a_frame_from_another_session_never_fits(
        seeds in seeds(), which in 0usize..2,
    ) {
        // The same two phones, the same labels and parameters, a different session.
        let mut earlier = pair_of(seeds, MAIN_LABEL, GUARDIAN_LABEL, PARAMS);
        let mut recorded: Vec<Frame> = Vec::new();
        run(&mut earlier, |_, parts| {
            recorded.push(frame_decode(&parts).unwrap());
            parts
        }).unwrap();
        let mut now = pair_of(seeds, MAIN_LABEL, GUARDIAN_LABEL, PARAMS);
        let outcome = run(&mut now, |index, parts| {
            // Frame 1 is the commit; swapping it changes nothing the later frames can hide.
            if index == which + 1 { frame_encode(&recorded[index]).unwrap() } else { parts }
        });
        prop_assert!(outcome.is_err());
    }

    #[test]
    fn a_commit_for_other_values_never_accepts_the_reveal(
        seeds in seeds(), other_label in label(), other_params in params(),
    ) {
        prop_assume!(other_label != MAIN_LABEL || other_params != PARAMS);
        let (key, guardian_key) = (Key::new(seeds.0), Key::new(seeds.1));
        let mut liar = Pairing::begin_main(&key, &other_label, OWNER_NAME, other_params, NOW).unwrap();
        let mut guardian = Pairing::begin_guardian(&guardian_key, GUARDIAN_LABEL, NOW).unwrap();
        let commit = liar.frame(&key, NOW).unwrap();
        guardian.accept(commit, NOW).unwrap();
        // The reveal comes from a main phone that committed to something else.
        let mut real = Pairing::begin_main(&key, MAIN_LABEL, OWNER_NAME, PARAMS, NOW).unwrap();
        real.frame(&key, NOW).unwrap();
        let mut real_guardian = Pairing::begin_guardian(&guardian_key, GUARDIAN_LABEL, NOW).unwrap();
        let real_commit = real.frame(&key, NOW).unwrap();
        real_guardian.accept(real_commit, NOW).unwrap();
        let answer = real_guardian.frame(&guardian_key, NOW).unwrap();
        real.accept(answer, NOW).unwrap();
        let reveal = real.frame(&key, NOW).unwrap();
        prop_assert_eq!(guardian.accept(reveal, NOW).err(), Some(PairError::CommitMismatch));
    }

    #[test]
    fn decoding_arbitrary_text_never_panics(
        parts in proptest::collection::vec("\\PC{0,120}", 0..6),
    ) {
        let _ = frame_decode(&parts);
    }

    #[test]
    fn decoding_a_mangled_frame_never_panics_and_never_changes_what_it_says(
        seed in 1u8..=255, byte in 0usize..200, value in any::<u8>(),
    ) {
        let key = Key::new(seed);
        let frame = Frame::PairReveal {
            pubkey: key.public_key().unwrap(),
            nonce: [seed; 16],
            label: MAIN_LABEL.to_owned(),
            owner_name: OWNER_NAME.to_owned(),
            params: PARAMS,
            signature: key.sign(&[seed; 32]).unwrap(),
        };
        let text: String = frame_encode(&frame).unwrap().concat();
        let mut raw = base64::Engine::decode(
            &base64::engine::general_purpose::URL_SAFE_NO_PAD,
            text.split(':').nth(2).unwrap(),
        ).unwrap();
        let at = byte % raw.len();
        raw[at] = value;
        let mangled = format!(
            "vgp1:1/1:{}",
            base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, &raw)
        );
        if let Ok(decoded) = frame_decode(&[mangled]) {
            // Whatever still decodes must be a frame that survives the round trip.
            prop_assert_eq!(over_the_wire(&decoded), decoded);
        }
    }

    #[test]
    fn frames_round_trip_for_any_content(
        commit in any::<[u8; 32]>(), hash in any::<[u8; 32]>(), signer in any::<[u8; 20]>(),
        data in proptest::collection::vec(any::<u8>(), 0..=1_784),
        chain_id in any::<u64>(), expires_at in any::<u64>(),
    ) {
        use alloy_primitives::{Address, U256};
        use vigil_core::pairing::PairRole;
        use vigil_core::vault::{Operation, SafeTx};
        let key = Key::new(7);
        let frames = [
            Frame::PairCommit { commit },
            Frame::Signature {
                safe_tx_hash: hash,
                signer: Address::from(signer),
                signature: key.sign(&hash).unwrap(),
            },
            Frame::SafeTxRequest {
                tx: SafeTx {
                    chain_id,
                    safe: Address::from(signer),
                    to: Address::from(signer),
                    value: U256::from_be_bytes(commit),
                    data,
                    operation: Operation::DelegateCall,
                    nonce: U256::from_be_bytes(hash),
                },
                origin: PairRole::Guardian,
                expires_at,
                owner_signature: [27; 65],
                signature: [28; 65],
            },
        ];
        for frame in frames {
            prop_assert_eq!(over_the_wire(&frame), frame);
        }
    }
}
