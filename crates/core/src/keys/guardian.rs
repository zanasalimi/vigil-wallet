//! The guardian secret: 16 bytes per slot, shown to the user as 12 guardian recovery words and
//! never derived from the wallet entropy or the other way round.
//!
//! Its keys are on no BIP-44 path, so the words imported into another wallet show unrelated
//! accounts and no guardian key:
//!
//! ```text
//! K   = HKDF-SHA256(ikm = guardian entropy, salt = "", info = "vigil-guardian-seed-v1", 64)
//! k_i = BIP-32 master key from K, child i' (hardened), 0 <= i < 64
//! ```
//!
//! The second persona's guardian entropy is one-way from the first's, like its wallet entropy.

use bip32::{ChildNumber, XPrv};
use hkdf::Hkdf;
use sha2::Sha256;
use zeroize::Zeroizing;

use super::slot::SecretKey;
use super::{KeyError, fill_random};
use crate::derivation::Entropy;

/// Tree keys per persona. An index is used for one guarding pairing and never again.
pub const GUARDIAN_KEYS: u8 = 64;
pub(crate) const GUARDIAN_ENTROPY_LEN: usize = 16;
const GUARDIAN_SEED_INFO: &[u8] = b"vigil-guardian-seed-v1";
const DECOY_GUARDIAN_INFO: &[u8] = b"vigil-decoy-guardian-v1";

/// What the key code asks of the pairing book.
pub trait GuardingBook {
    /// Whether any pairing in which this persona guards is active.
    fn guarding_active(&self) -> bool;
}

/// No `Debug`, `Display` or `Clone`; zeroized on drop.
pub struct GuardianEntropy(Zeroizing<[u8; GUARDIAN_ENTROPY_LEN]>);

/// Which key a guarding pairing signs with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GuardianKey {
    /// Wallet account 0 of an install that was a guardian before every install became a
    /// wallet. Only on a slot that reserves it.
    Legacy,
    /// `k_index` of the guardian entropy.
    Tree { index: u8 },
}

impl GuardianEntropy {
    /// Fresh entropy from the operating system's CSPRNG.
    pub fn generate() -> Result<Self, KeyError> {
        let mut bytes = Zeroizing::new([0u8; GUARDIAN_ENTROPY_LEN]);
        fill_random(&mut *bytes)?;
        Ok(Self(bytes))
    }

    pub(crate) fn from_bytes(bytes: &[u8]) -> Result<Self, KeyError> {
        let bytes: [u8; GUARDIAN_ENTROPY_LEN] =
            bytes.try_into().map_err(|_| KeyError::InvalidEntropy)?;
        Ok(Self(Zeroizing::new(bytes)))
    }

    /// From guardian recovery words, which are always 12.
    pub fn from_words(words: &Entropy) -> Result<Self, KeyError> {
        if words.as_bytes().len() != GUARDIAN_ENTROPY_LEN {
            return Err(KeyError::InvalidWordCount);
        }
        Self::from_bytes(words.as_bytes())
    }

    pub(crate) fn as_bytes(&self) -> &[u8; GUARDIAN_ENTROPY_LEN] {
        &self.0
    }

    /// The 12 words that restore this entropy.
    pub(crate) fn words(&self) -> Result<Entropy, KeyError> {
        Entropy::from_bytes(self.as_bytes()).map_err(|_| KeyError::Internal)
    }

    /// The second persona's guardian entropy.
    pub fn decoy(&self) -> Result<Self, KeyError> {
        let mut decoy = Zeroizing::new([0u8; GUARDIAN_ENTROPY_LEN]);
        Hkdf::<Sha256>::new(Some(&[]), self.as_bytes())
            .expand(DECOY_GUARDIAN_INFO, &mut *decoy)
            .map_err(|_| KeyError::Internal)?;
        Ok(Self(decoy))
    }

    #[cfg(test)]
    pub(crate) fn same_as(&self, other: &Self) -> bool {
        self.0 == other.0
    }

    /// `K`, the BIP-32 seed of the tree.
    fn seed(&self) -> Result<Zeroizing<[u8; 64]>, KeyError> {
        let mut seed = Zeroizing::new([0u8; 64]);
        Hkdf::<Sha256>::new(Some(&[]), self.as_bytes())
            .expand(GUARDIAN_SEED_INFO, &mut *seed)
            .map_err(|_| KeyError::Internal)?;
        Ok(seed)
    }

    /// `k_index`, for index below [`GUARDIAN_KEYS`].
    pub(crate) fn key(&self, index: u8) -> Result<SecretKey, KeyError> {
        if index >= GUARDIAN_KEYS {
            return Err(KeyError::IndexOutOfRange);
        }
        let child = ChildNumber::new(u32::from(index), true).map_err(|_| KeyError::Internal)?;
        let key = XPrv::new(self.seed()?.as_slice())
            .and_then(|master| master.derive_child(child))
            .map_err(|_| KeyError::Internal)?;
        Ok(Zeroizing::new(key.private_key().to_bytes().into()))
    }

    /// Every tree key, in index order.
    pub(crate) fn keys(&self) -> Result<Vec<SecretKey>, KeyError> {
        let master = XPrv::new(self.seed()?.as_slice()).map_err(|_| KeyError::Internal)?;
        (0..u32::from(GUARDIAN_KEYS))
            .map(|index| {
                let child = ChildNumber::new(index, true).map_err(|_| KeyError::Internal)?;
                let key = master.derive_child(child).map_err(|_| KeyError::Internal)?;
                Ok(Zeroizing::new(key.private_key().to_bytes().into()))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::indexing_slicing,
        reason = "tests assert by panicking"
    )]

    use serde_json::Value;

    use super::*;

    const VECTORS: &str = include_str!("../../../../fixtures/guardian-keys.json");

    fn hex(value: &Value) -> Vec<u8> {
        let text = value.as_str().unwrap();
        (0..text.len())
            .step_by(2)
            .map(|at| u8::from_str_radix(&text[at..at + 2], 16).unwrap())
            .collect()
    }

    fn cases() -> Vec<Value> {
        let vectors: Value = serde_json::from_str(VECTORS).unwrap();
        vectors["cases"].as_array().unwrap().clone()
    }

    #[test]
    fn keys_match_the_independent_vectors() {
        for case in cases() {
            let words = Entropy::from_mnemonic(case["words"].as_str().unwrap()).unwrap();
            let entropy = GuardianEntropy::from_words(&words).unwrap();
            assert_eq!(entropy.as_bytes().to_vec(), hex(&case["entropy"]));
            assert_eq!(entropy.seed().unwrap().to_vec(), hex(&case["seed"]));
            for index in [0u8, 1, 63] {
                assert_eq!(
                    entropy.key(index).unwrap().to_vec(),
                    hex(&case["keys"][index.to_string()]),
                    "k_{index}"
                );
            }
            let decoy = entropy.decoy().unwrap();
            assert_eq!(decoy.as_bytes().to_vec(), hex(&case["decoy"]["entropy"]));
            assert_eq!(decoy.key(0).unwrap().to_vec(), hex(&case["decoy"]["key_0"]));
        }
    }

    #[test]
    fn all_keys_agree_with_each_key_and_stop_at_sixty_four() {
        let entropy = GuardianEntropy::from_bytes(&[9; 16]).unwrap();
        let keys = entropy.keys().unwrap();
        assert_eq!(keys.len(), usize::from(GUARDIAN_KEYS));
        for index in [0u8, 17, 63] {
            assert_eq!(*keys[usize::from(index)], *entropy.key(index).unwrap());
        }
        assert_eq!(entropy.key(64).err(), Some(KeyError::IndexOutOfRange));
        assert_eq!(entropy.key(u8::MAX).err(), Some(KeyError::IndexOutOfRange));
    }

    #[test]
    fn tree_keys_are_not_the_wallet_accounts_of_the_same_words() {
        let words = Entropy::from_bytes(&[9; 16]).unwrap();
        let entropy = GuardianEntropy::from_words(&words).unwrap();
        let wallet = words.wallet();
        for index in 0..4u8 {
            assert_ne!(
                *entropy.key(index).unwrap(),
                *wallet.private_key(u32::from(index)).unwrap()
            );
        }
    }

    #[test]
    fn only_twelve_words_are_guardian_words() {
        let long = Entropy::from_bytes(&[1; 32]).unwrap();
        assert_eq!(
            GuardianEntropy::from_words(&long).err(),
            Some(KeyError::InvalidWordCount)
        );
        assert_eq!(
            GuardianEntropy::from_bytes(&[1; 15]).err(),
            Some(KeyError::InvalidEntropy)
        );
    }

    #[test]
    fn fresh_entropy_differs_and_round_trips_through_its_words() {
        let first = GuardianEntropy::generate().unwrap();
        let second = GuardianEntropy::generate().unwrap();
        assert!(!first.same_as(&second));
        let again = GuardianEntropy::from_words(&first.words().unwrap()).unwrap();
        assert!(first.same_as(&again));
        assert!(!first.same_as(&first.decoy().unwrap()));
    }
}
