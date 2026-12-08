#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "fixture helpers outside #[test] functions; a bad fixture should fail the test"
)]

//! Property tests for mnemonic encoding and decoy entropy.

use bip39::Language;
use proptest::prelude::*;
use sha2::{Digest, Sha256};
use vigil_core::derivation::{DerivationError, Entropy};

fn entropy_bytes() -> impl Strategy<Value = Vec<u8>> {
    prop_oneof![
        proptest::collection::vec(any::<u8>(), 16),
        proptest::collection::vec(any::<u8>(), 32),
    ]
}

/// Encodes entropy into words with the given checksum value, independently of the code under
/// test, so a wrong checksum can be produced on purpose.
fn encode_with_checksum(entropy: &[u8], checksum: u8) -> String {
    let checksum_bits = entropy.len() / 4;
    let mut bits: Vec<bool> = entropy
        .iter()
        .flat_map(|byte| (0..8).rev().map(move |shift| (byte >> shift) & 1 == 1))
        .collect();
    bits.extend(
        (0..checksum_bits)
            .rev()
            .map(|shift| (checksum >> shift) & 1 == 1),
    );
    let words = Language::English.word_list();
    bits.chunks(11)
        .map(|chunk| {
            let index = chunk
                .iter()
                .fold(0usize, |acc, bit| (acc << 1) | usize::from(*bit));
            words[index]
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn correct_checksum(entropy: &[u8]) -> u8 {
    let checksum_bits = entropy.len() / 4;
    Sha256::digest(entropy)[0] >> (8 - checksum_bits)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 256, ..ProptestConfig::default() })]

    #[test]
    fn entropy_round_trips_through_the_mnemonic(bytes in entropy_bytes()) {
        let entropy = Entropy::from_bytes(&bytes).unwrap();
        let restored = Entropy::from_mnemonic(&entropy.mnemonic()).unwrap();
        prop_assert_eq!(restored.as_bytes(), bytes.as_slice());
        prop_assert_eq!(
            restored.wallet().address(0).unwrap(),
            entropy.wallet().address(0).unwrap()
        );
    }

    #[test]
    fn independent_encoding_with_the_correct_checksum_is_accepted(bytes in entropy_bytes()) {
        let phrase = encode_with_checksum(&bytes, correct_checksum(&bytes));
        let parsed = Entropy::from_mnemonic(&phrase).unwrap();
        prop_assert_eq!(parsed.as_bytes(), bytes.as_slice());
    }

    #[test]
    fn any_wrong_checksum_is_refused(bytes in entropy_bytes(), offset in 1u8..=255) {
        let checksum_bits = bytes.len() / 4;
        let modulus = 1u16 << checksum_bits;
        let correct = correct_checksum(&bytes);
        let delta = u16::from(offset) % (modulus - 1) + 1;
        let wrong = u8::try_from((u16::from(correct) + delta) % modulus).unwrap();
        prop_assert_ne!(wrong, correct);

        let phrase = encode_with_checksum(&bytes, wrong);
        prop_assert_eq!(Entropy::from_mnemonic(&phrase).err(), Some(DerivationError::InvalidChecksum));
    }

    #[test]
    fn decoy_is_deterministic_same_length_and_different(bytes in entropy_bytes()) {
        let entropy = Entropy::from_bytes(&bytes).unwrap();
        let decoy = entropy.decoy().unwrap();
        prop_assert_eq!(decoy.as_bytes().len(), bytes.len());
        prop_assert_ne!(decoy.as_bytes(), bytes.as_slice());
        let again = entropy.decoy().unwrap();
        prop_assert_eq!(decoy.as_bytes(), again.as_bytes());
    }
}
