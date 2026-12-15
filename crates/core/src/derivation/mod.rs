//! BIP-39 mnemonics, BIP-32/44 key derivation for EVM accounts, and the decoy persona's entropy.
//!
//! The wallet uses English mnemonics of 12 or 24 words, no BIP-39 passphrase, and accounts at
//! `m/44'/60'/0'/0/i`. Secret types zeroize on drop and implement neither `Debug`, `Display`
//! nor `Clone`.

use alloy_primitives::{Address, keccak256};
use bip32::{ChildNumber, XPrv};
use bip39::{Language, Mnemonic};
use hkdf::Hkdf;
use sha2::Sha256;
use zeroize::Zeroizing;

#[cfg(test)]
mod tests;

const DECOY_INFO: &[u8] = b"vigil-decoy-entropy-v1";

/// The longest English word has 8 letters, so 24 words and 23 spaces fit without the `String`
/// reallocating and leaving an unzeroized copy of the phrase behind.
const MAX_PHRASE_LEN: usize = 24 * 9;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum DerivationError {
    #[error("Entropy must be 16 or 32 bytes.")]
    InvalidEntropyLength,
    #[error("A recovery phrase has 12 or 24 words.")]
    InvalidWordCount,
    #[error("The recovery phrase contains a word that is not in the English word list.")]
    UnknownWord,
    #[error("The recovery phrase checksum does not match. Check each word and their order.")]
    InvalidChecksum,
    #[error("Account index must be below 2^31.")]
    IndexOutOfRange,
    #[error("The system random number generator failed.")]
    Randomness,
    #[error("Key derivation failed.")]
    KeyDerivation,
}

/// The BIP-39 English word list, in index order.
pub fn word_list() -> &'static [&'static str; 2048] {
    Language::English.word_list()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WordCount {
    Twelve,
    TwentyFour,
}

impl WordCount {
    fn entropy_len(self) -> usize {
        match self {
            Self::Twelve => 16,
            Self::TwentyFour => 32,
        }
    }
}

/// BIP-39 entropy of 16 or 32 bytes, with its mnemonic.
pub struct Entropy {
    bytes: Zeroizing<Vec<u8>>,
    mnemonic: Mnemonic,
}

impl Entropy {
    /// Fresh entropy from the operating system's CSPRNG.
    pub fn generate(word_count: WordCount) -> Result<Self, DerivationError> {
        let mut bytes = Zeroizing::new(vec![0u8; word_count.entropy_len()]);
        getrandom::fill(&mut bytes).map_err(|_| DerivationError::Randomness)?;
        Self::from_bytes(&bytes)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, DerivationError> {
        if bytes.len() != 16 && bytes.len() != 32 {
            return Err(DerivationError::InvalidEntropyLength);
        }
        let mnemonic = Mnemonic::from_entropy_in(Language::English, bytes)
            .map_err(|_| DerivationError::InvalidEntropyLength)?;
        Ok(Self {
            bytes: Zeroizing::new(bytes.to_vec()),
            mnemonic,
        })
    }

    /// Parses an English mnemonic and verifies its checksum. Words must be lower case and may
    /// be separated by any whitespace.
    pub fn from_mnemonic(phrase: &str) -> Result<Self, DerivationError> {
        let word_count = phrase.split_whitespace().count();
        if word_count != 12 && word_count != 24 {
            return Err(DerivationError::InvalidWordCount);
        }
        // The English list is ASCII, so no NFKD pass is needed; skipping it also avoids an
        // unzeroized normalised copy of the phrase.
        let mnemonic = Mnemonic::parse_in_normalized(Language::English, phrase).map_err(
            |error| match error {
                bip39::Error::BadWordCount(_) => DerivationError::InvalidWordCount,
                bip39::Error::UnknownWord(_) | bip39::Error::AmbiguousLanguages(_) => {
                    DerivationError::UnknownWord
                }
                bip39::Error::InvalidChecksum => DerivationError::InvalidChecksum,
                bip39::Error::BadEntropyBitCount(_) => DerivationError::InvalidEntropyLength,
            },
        )?;
        let (array, len) = mnemonic.to_entropy_array();
        let array = Zeroizing::new(array);
        let bytes = array
            .get(..len)
            .ok_or(DerivationError::InvalidEntropyLength)?;
        Ok(Self {
            bytes: Zeroizing::new(bytes.to_vec()),
            mnemonic,
        })
    }

    /// Parses packed BIP-39 English word indices: one big-endian `u16` per word, 12 or 24
    /// words. The checksum is verified, so a mistyped word is rejected.
    pub fn from_word_indices(packed: &[u8]) -> Result<Self, DerivationError> {
        if packed.len() != 24 && packed.len() != 48 {
            return Err(DerivationError::InvalidWordCount);
        }
        let list = Language::English.word_list();
        let mut phrase = Zeroizing::new(String::with_capacity(MAX_PHRASE_LEN));
        for (position, [high, low]) in packed.as_chunks::<2>().0.iter().enumerate() {
            let index = usize::from(u16::from_be_bytes([*high, *low]));
            let word = list.get(index).ok_or(DerivationError::UnknownWord)?;
            if position > 0 {
                phrase.push(' ');
            }
            phrase.push_str(word);
        }
        Self::from_mnemonic(&phrase)
    }

    /// The mnemonic's words as packed big-endian `u16` indices into [`word_list`].
    pub fn word_indices(&self) -> Zeroizing<Vec<u8>> {
        let mut packed = Zeroizing::new(Vec::with_capacity(48));
        for index in self.mnemonic.word_indices() {
            // The list has 2048 words, so an index always fits.
            packed.extend_from_slice(&u16::try_from(index).unwrap_or(0).to_be_bytes());
        }
        packed
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }

    /// The words separated by single spaces.
    pub fn mnemonic(&self) -> Zeroizing<String> {
        let mut phrase = Zeroizing::new(String::with_capacity(MAX_PHRASE_LEN));
        for (position, word) in self.mnemonic.words().enumerate() {
            if position > 0 {
                phrase.push(' ');
            }
            phrase.push_str(word);
        }
        phrase
    }

    /// The decoy persona's entropy. It is one-way from this entropy, so unlocking the decoy
    /// never touches the real keys, and restoring the real entropy restores the decoy too.
    pub fn decoy(&self) -> Result<Self, DerivationError> {
        let mut decoy = Zeroizing::new(vec![0u8; self.bytes.len()]);
        Hkdf::<Sha256>::new(Some(&[]), &self.bytes)
            .expand(DECOY_INFO, &mut decoy)
            .map_err(|_| DerivationError::KeyDerivation)?;
        Self::from_bytes(&decoy)
    }

    /// Runs the BIP-39 seed function. The wallet never uses a BIP-39 passphrase.
    pub fn wallet(&self) -> Wallet {
        self.wallet_with_passphrase("")
    }

    fn wallet_with_passphrase(&self, passphrase: &str) -> Wallet {
        Wallet {
            seed: Zeroizing::new(self.mnemonic.to_seed_normalized(passphrase)),
        }
    }
}

/// The 64-byte BIP-39 seed and the accounts derived from it.
pub struct Wallet {
    seed: Zeroizing<[u8; 64]>,
}

impl Wallet {
    /// Address of the account at `m/44'/60'/0'/0/index`. Its `Display` form is EIP-55
    /// checksummed.
    pub fn address(&self, index: u32) -> Result<Address, DerivationError> {
        let key = self.account_key(index)?;
        let point = key.private_key().verifying_key().to_sec1_point(false);
        let coordinates: &[u8; 64] = point
            .as_bytes()
            .get(1..)
            .and_then(|tail| tail.try_into().ok())
            .ok_or(DerivationError::KeyDerivation)?;
        Ok(Address::from_word(keccak256(coordinates)))
    }

    /// The 32-byte private key of the account at `m/44'/60'/0'/0/index`, for the signer.
    pub fn private_key(&self, index: u32) -> Result<Zeroizing<[u8; 32]>, DerivationError> {
        let key = self.account_key(index)?;
        let bytes: [u8; 32] = key.private_key().to_bytes().into();
        Ok(Zeroizing::new(bytes))
    }

    /// The private keys of accounts `0..count`, deriving their common parent once.
    pub fn private_keys(&self, count: u32) -> Result<Vec<Zeroizing<[u8; 32]>>, DerivationError> {
        let child = |number, hardened| {
            ChildNumber::new(number, hardened).map_err(|_| DerivationError::IndexOutOfRange)
        };
        let parent = derive_key(
            self.seed.as_slice(),
            &[
                child(44, true)?,
                child(60, true)?,
                child(0, true)?,
                child(0, false)?,
            ],
        )?;
        (0..count)
            .map(|index| {
                let key = parent
                    .derive_child(child(index, false)?)
                    .map_err(|_| DerivationError::KeyDerivation)?;
                Ok(Zeroizing::new(key.private_key().to_bytes().into()))
            })
            .collect()
    }

    fn account_key(&self, index: u32) -> Result<XPrv, DerivationError> {
        let child = |number, hardened| {
            ChildNumber::new(number, hardened).map_err(|_| DerivationError::IndexOutOfRange)
        };
        let path = [
            child(44, true)?,
            child(60, true)?,
            child(0, true)?,
            child(0, false)?,
            child(index, false)?,
        ];
        derive_key(self.seed.as_slice(), &path)
    }
}

fn derive_key(seed: &[u8], path: &[ChildNumber]) -> Result<XPrv, DerivationError> {
    let mut key = XPrv::new(seed).map_err(|_| DerivationError::KeyDerivation)?;
    for child in path {
        key = key
            .derive_child(*child)
            .map_err(|_| DerivationError::KeyDerivation)?;
    }
    Ok(key)
}
