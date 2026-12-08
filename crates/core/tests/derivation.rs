#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "fixture helpers outside #[test] functions; a bad fixture should fail the test"
)]

//! Public behaviour of mnemonic handling, decoy entropy and EVM address derivation.
//!
//! Every mnemonic here is a well-known public test phrase. None of them may ever hold funds.

use vigil_core::derivation::{DerivationError, Entropy, WordCount};

/// English vectors from the reference BIP-39 implementation (trezor/python-mnemonic,
/// vectors.json), one per line: entropy, mnemonic, seed and root key, separated by tabs.
const TREZOR_VECTORS: &str = include_str!("data/derivation/bip39_trezor_english.tsv");

const ABANDON_ABOUT: &str = "abandon abandon abandon abandon abandon abandon abandon abandon \
                             abandon abandon abandon about";
const TEST_JUNK: &str = "test test test test test test test test test test test junk";

fn trezor_vectors() -> Vec<(Vec<u8>, String)> {
    TREZOR_VECTORS
        .lines()
        .map(|line| {
            let fields: Vec<&str> = line.split('\t').collect();
            let entropy = alloy_primitives::hex::decode(fields[0]).unwrap();
            (entropy, fields[1].to_owned())
        })
        .collect()
}

fn checksummed_addresses(phrase: &str, count: u32) -> Vec<String> {
    let wallet = Entropy::from_mnemonic(phrase).unwrap().wallet();
    (0..count)
        .map(|index| wallet.address(index).unwrap().to_checksum(None))
        .collect()
}

#[test]
fn abandon_about_derives_the_known_ethereum_addresses() {
    assert_eq!(
        checksummed_addresses(ABANDON_ABOUT, 5),
        [
            "0x9858EfFD232B4033E47d90003D41EC34EcaEda94",
            "0x6Fac4D18c912343BF86fa7049364Dd4E424Ab9C0",
            "0xb6716976A3ebe8D39aCEB04372f22Ff8e6802D7A",
            "0xF3f50213C1d2e255e4B2bAD430F8A38EEF8D718E",
            "0x51cA8ff9f1C0a99f88E86B8112eA3237F55374cA",
        ]
    );
}

#[test]
fn test_junk_derives_the_known_development_node_addresses() {
    assert_eq!(
        checksummed_addresses(TEST_JUNK, 3),
        [
            "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
            "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
            "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
        ]
    );
}

#[test]
fn trezor_vectors_map_entropy_to_mnemonic_and_back() {
    let mut checked = 0;
    for (entropy, phrase) in trezor_vectors() {
        if entropy.len() == 24 {
            continue;
        }
        let from_entropy = Entropy::from_bytes(&entropy).unwrap();
        assert_eq!(from_entropy.mnemonic().as_str(), phrase);
        let from_phrase = Entropy::from_mnemonic(&phrase).unwrap();
        assert_eq!(from_phrase.as_bytes(), entropy.as_slice());
        checked += 1;
    }
    assert_eq!(checked, 16);
}

#[test]
fn eighteen_word_trezor_vectors_are_refused() {
    let mut checked = 0;
    for (entropy, phrase) in trezor_vectors() {
        if entropy.len() != 24 {
            continue;
        }
        assert!(matches!(
            Entropy::from_bytes(&entropy),
            Err(DerivationError::InvalidEntropyLength)
        ));
        assert!(matches!(
            Entropy::from_mnemonic(&phrase),
            Err(DerivationError::InvalidWordCount)
        ));
        checked += 1;
    }
    assert_eq!(checked, 8);
}

#[test]
fn generated_mnemonics_have_the_requested_length_and_round_trip() {
    for (word_count, words, bytes) in [(WordCount::Twelve, 12, 16), (WordCount::TwentyFour, 24, 32)]
    {
        let entropy = Entropy::generate(word_count).unwrap();
        assert_eq!(entropy.as_bytes().len(), bytes);
        let phrase = entropy.mnemonic();
        assert_eq!(phrase.split(' ').count(), words);
        let restored = Entropy::from_mnemonic(&phrase).unwrap();
        assert_eq!(restored.as_bytes(), entropy.as_bytes());
    }
}

#[test]
fn generated_entropy_is_not_repeated() {
    let first = Entropy::generate(WordCount::Twelve).unwrap();
    let second = Entropy::generate(WordCount::Twelve).unwrap();
    assert_ne!(first.as_bytes(), second.as_bytes());
}

#[test]
fn malformed_phrases_are_refused_with_the_reason() {
    let cases = [
        (
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
            DerivationError::InvalidWordCount,
        ),
        ("", DerivationError::InvalidWordCount),
        (
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
            DerivationError::InvalidWordCount,
        ),
        (
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon",
            DerivationError::InvalidChecksum,
        ),
        (
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abaut",
            DerivationError::UnknownWord,
        ),
        (
            "Abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
            DerivationError::UnknownWord,
        ),
    ];
    for (phrase, expected) in cases {
        assert_eq!(
            Entropy::from_mnemonic(phrase).err(),
            Some(expected),
            "{phrase}"
        );
    }
}

#[test]
fn surrounding_and_repeated_whitespace_is_accepted() {
    let spaced = format!("  {}\n", ABANDON_ABOUT.replace(' ', "  "));
    let entropy = Entropy::from_mnemonic(&spaced).unwrap();
    assert_eq!(entropy.as_bytes(), [0u8; 16]);
}

#[test]
fn entropy_of_other_lengths_is_refused() {
    for length in [0, 15, 17, 20, 24, 31, 33, 64] {
        assert_eq!(
            Entropy::from_bytes(&vec![0u8; length]).err(),
            Some(DerivationError::InvalidEntropyLength)
        );
    }
}

#[test]
fn decoy_entropy_matches_independently_computed_hkdf_output() {
    let cases = [
        (
            "00000000000000000000000000000000",
            "ad54e862ce4cc7c66cb8f1d9266facac",
        ),
        (
            "7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f",
            "d9a31170fa7484ecce2a01e20066e069",
        ),
        (
            "0000000000000000000000000000000000000000000000000000000000000000",
            "5b8111178e6891df89e3c270db60a12b505322a3fc163e2badbd68b45208e5b8",
        ),
        (
            "8080808080808080808080808080808080808080808080808080808080808080",
            "b3dd61d5673b94db45fbb15650097f5998af0af8bbaa535dbdf2ed25b368ecd3",
        ),
    ];
    for (real, decoy) in cases {
        let real = Entropy::from_bytes(&alloy_primitives::hex::decode(real).unwrap()).unwrap();
        assert_eq!(
            alloy_primitives::hex::encode(real.decoy().unwrap().as_bytes()),
            decoy
        );
    }
}

#[test]
fn decoy_is_deterministic_and_differs_from_real() {
    let real = Entropy::from_mnemonic(ABANDON_ABOUT).unwrap();
    let decoy = real.decoy().unwrap();
    let again = Entropy::from_mnemonic(ABANDON_ABOUT)
        .unwrap()
        .decoy()
        .unwrap();

    assert_eq!(decoy.as_bytes(), again.as_bytes());
    assert_ne!(decoy.as_bytes(), real.as_bytes());
    assert_ne!(decoy.mnemonic().as_str(), ABANDON_ABOUT);

    let real_wallet = real.wallet();
    let decoy_wallet = decoy.wallet();
    for index in 0..3 {
        assert_ne!(
            real_wallet.address(index).unwrap(),
            decoy_wallet.address(index).unwrap()
        );
        assert_eq!(
            decoy_wallet.address(index).unwrap(),
            again.wallet().address(index).unwrap()
        );
    }
}

#[test]
fn decoy_mnemonic_restores_the_decoy_wallet() {
    let decoy = Entropy::from_mnemonic(TEST_JUNK).unwrap().decoy().unwrap();
    let restored = Entropy::from_mnemonic(&decoy.mnemonic()).unwrap();
    assert_eq!(restored.as_bytes(), decoy.as_bytes());
    assert_eq!(
        restored.wallet().address(0).unwrap(),
        decoy.wallet().address(0).unwrap()
    );
}

#[test]
fn address_index_must_be_non_hardened() {
    let wallet = Entropy::from_mnemonic(ABANDON_ABOUT).unwrap().wallet();
    assert!(wallet.address((1 << 31) - 1).is_ok());
    assert_eq!(
        wallet.address(1 << 31).err(),
        Some(DerivationError::IndexOutOfRange)
    );
    assert_eq!(
        wallet.address(u32::MAX).err(),
        Some(DerivationError::IndexOutOfRange)
    );
}

#[test]
fn word_indices_of_the_all_zero_entropy_are_the_published_ones() {
    // Entropy of zeros is "abandon" eleven times and "about": indices 0 and 3.
    let entropy = Entropy::from_bytes(&[0u8; 16]).unwrap();
    let mut expected = vec![0u8; 22];
    expected.extend_from_slice(&[0, 3]);
    assert_eq!(entropy.word_indices().as_slice(), expected);
    assert_eq!(
        Entropy::from_word_indices(&expected)
            .unwrap()
            .mnemonic()
            .as_str(),
        ABANDON_ABOUT
    );
}

#[test]
fn the_word_list_is_the_bip39_english_list() {
    let words = vigil_core::derivation::word_list();
    assert_eq!(words.len(), 2048);
    assert_eq!(
        (words[0], words[3], words[2047]),
        ("abandon", "about", "zoo")
    );
}

#[test]
fn malformed_word_indices_are_refused() {
    let valid = Entropy::from_bytes(&[0u8; 16])
        .unwrap()
        .word_indices()
        .to_vec();
    assert_eq!(
        Entropy::from_word_indices(&[]).err(),
        Some(DerivationError::InvalidWordCount)
    );
    for length in [22usize, 23, 25, 26, 47, 49] {
        assert_eq!(
            Entropy::from_word_indices(&vec![0u8; length]).err(),
            Some(DerivationError::InvalidWordCount),
            "{length} bytes"
        );
    }
    let mut out_of_range = valid.clone();
    out_of_range[0..2].copy_from_slice(&2048u16.to_be_bytes());
    assert_eq!(
        Entropy::from_word_indices(&out_of_range).err(),
        Some(DerivationError::UnknownWord)
    );
    let mut bad_checksum = valid;
    bad_checksum[22..].copy_from_slice(&4u16.to_be_bytes());
    assert_eq!(
        Entropy::from_word_indices(&bad_checksum).err(),
        Some(DerivationError::InvalidChecksum)
    );
}

#[test]
fn private_keys_match_the_known_development_keys() {
    let wallet = Entropy::from_mnemonic(TEST_JUNK).unwrap().wallet();
    assert_eq!(
        wallet.private_key(0).unwrap().as_slice(),
        alloy_primitives::hex!("ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80")
    );
    assert_eq!(
        wallet.private_key(1).unwrap().as_slice(),
        alloy_primitives::hex!("59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d")
    );
    assert_eq!(
        wallet.private_key(1 << 31).err(),
        Some(DerivationError::IndexOutOfRange)
    );
}
