//! Vectors that need access to the passphrase and to arbitrary derivation paths, neither of
//! which the wallet exposes.

use alloy_primitives::hex;
use bip32::{ChildNumber, DerivationPath, Prefix};

use super::{Entropy, derive_key};

/// English vectors from the reference BIP-39 implementation (trezor/python-mnemonic,
/// vectors.json), one per line: entropy, mnemonic, seed and root key, separated by tabs.
const TREZOR_VECTORS: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/data/derivation/bip39_trezor_english.tsv"
));

/// Test vectors 1 to 3 from BIP-32, one chain per line: seed, path, xpub and xprv, separated
/// by tabs.
const BIP32_VECTORS: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/data/derivation/bip32_vectors.tsv"
));

fn rows(table: &str) -> impl Iterator<Item = Vec<&str>> {
    table.lines().map(|line| line.split('\t').collect())
}

fn path(text: &str) -> Vec<ChildNumber> {
    text.parse::<DerivationPath>().unwrap().iter().collect()
}

#[test]
fn trezor_vectors_give_the_published_seed_and_root_key() {
    let mut checked = 0;
    for vector in rows(TREZOR_VECTORS) {
        let entropy = hex::decode(vector[0]).unwrap();
        if entropy.len() == 24 {
            continue;
        }
        let wallet = Entropy::from_bytes(&entropy)
            .unwrap()
            .wallet_with_passphrase("TREZOR");
        assert_eq!(hex::encode(wallet.seed.as_slice()), vector[2]);

        let root = derive_key(wallet.seed.as_slice(), &[]).unwrap();
        assert_eq!(root.to_string(Prefix::XPRV).as_str(), vector[3]);
        checked += 1;
    }
    assert_eq!(checked, 16);
}

#[test]
fn bip32_vectors_give_the_published_extended_keys() {
    let mut checked = 0;
    for chain in rows(BIP32_VECTORS) {
        let seed = hex::decode(chain[0]).unwrap();
        let key = derive_key(&seed, &path(chain[1])).unwrap();
        assert_eq!(key.public_key().to_string(Prefix::XPUB), chain[2]);
        assert_eq!(key.to_string(Prefix::XPRV).as_str(), chain[3]);
        checked += 1;
    }
    assert_eq!(checked, 14);
}

#[test]
fn account_key_uses_the_bip44_ethereum_path() {
    let wallet = Entropy::from_bytes(&[0u8; 16]).unwrap().wallet();
    for index in [0, 1, 7, (1 << 31) - 1] {
        let expected = derive_key(
            wallet.seed.as_slice(),
            &path(&format!("m/44'/60'/0'/0/{index}")),
        )
        .unwrap();
        let actual = wallet.account_key(index).unwrap();
        assert_eq!(
            actual.to_string(Prefix::XPRV).as_str(),
            expected.to_string(Prefix::XPRV).as_str()
        );
    }
}

#[test]
fn private_keys_in_a_batch_equal_each_key_on_its_own() {
    let entropy = Entropy::from_bytes(&[3; 16]).unwrap();
    let wallet = entropy.wallet();
    let keys = wallet.private_keys(5).unwrap();
    assert_eq!(keys.len(), 5);
    for (index, key) in (0u32..).zip(&keys) {
        assert_eq!(**key, *wallet.private_key(index).unwrap());
    }
    assert!(wallet.private_keys(0).unwrap().is_empty());
}
