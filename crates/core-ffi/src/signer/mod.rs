//! The native signer surface: key storage, unlock and the signing gate. Present only with the
//! `signer` feature, so the TypeScript bindings never see it. Passwords and passphrases arrive
//! as bytes and move into `Zeroizing` storage immediately; mnemonic words cross only as packed
//! BIP-39 word indices.

mod alerts;
mod attempts;
mod book;
mod errors;
mod guardian;
mod hardware;
mod pairing;
mod session;
mod wallets;

use std::sync::Arc;

use vigil_core::derivation::{self, Entropy};
use vigil_core::keys as core;
use zeroize::Zeroizing;

pub use alerts::{FilterEntry, FilterUpdate, wake_matches};
pub use attempts::{
    AttemptCheck, Clock, attempt_begin, attempt_biometric_result, attempt_failures,
    attempt_password_unlocked, attempt_state_new, attempt_wait_secs, password_required,
};
pub use book::{
    BookError, BookPairing, BookView, DelayReads, GuardianCandidate, GuardianKey, PairKey,
    PinState, Recovered, RecoveredVault, ReleaseTicket, SlotPlan, SuccessorView, VaultKey,
    VaultSlot, VaultView, book_abandon, book_cosigned, book_delay_nonce_reads, book_empty,
    book_forget, book_from_record_json, book_handing_over, book_joined, book_paired, book_planned,
    book_provisional, book_record, book_recovered, book_renamed, book_replaced, book_slot_plan,
    book_staged, book_verified, book_view,
};
pub use errors::{BackupError, KeyError, UnlockError};
pub use guardian::{FeeInput, GuardianError, GuardianRequest};
pub use hardware::{HardwareBinding, HardwareError, HardwareKind, SlotId};
pub use pairing::{
    Confirmed, PairError, PairedRecord, Pairing, ReleaseRequest, pair_release_reply,
    pair_sign_release_request, pair_vault_code, pair_verify_release_reply,
    pair_verify_release_request,
};
pub use session::{
    BackupWritten, Confirmation, GatedSignError, SealedPersona, Session, WordAnswer,
};
pub use wallets::{
    Reconciled, WalletChange, WalletChangeSet, WalletEntry, WalletError, WalletImported,
    WalletKind, WalletListView, WalletReconciled, WalletRemoved, max_wallets, pad_wallet_address,
    wallet_list_mark_backed_up, wallet_list_rename, wallet_list_view, wallet_name_check,
};

use crate::guard::guarded;
use hardware::Native;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum WordCount {
    Twelve,
    TwentyFour,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct KdfParams {
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u8,
}

impl From<KdfParams> for core::KdfParams {
    fn from(params: KdfParams) -> Self {
        Self {
            memory_kib: params.memory_kib,
            iterations: params.iterations,
            parallelism: params.parallelism,
        }
    }
}

impl From<core::KdfParams> for KdfParams {
    fn from(params: core::KdfParams) -> Self {
        Self {
            memory_kib: params.memory_kib,
            iterations: params.iterations,
            parallelism: params.parallelism,
        }
    }
}

/// Smallest parameters at or above the floor that take at least 500 ms on this device.
#[uniffi::export]
pub fn calibrate_kdf() -> Result<KdfParams, KeyError> {
    guarded(|| Ok(core::calibrate_kdf()?.into()))
}

/// Smallest backup parameters at or above the floor (131 072 KiB, 4 iterations, parallelism 1)
/// that take at least 2 s on this device.
#[uniffi::export]
pub fn calibrate_backup_kdf() -> Result<KdfParams, KeyError> {
    guarded(|| Ok(core::calibrate_backup_kdf()?.into()))
}

/// BIP-39 entropy. No `Debug`, `Display` or `Clone`; zeroized on drop.
#[derive(uniffi::Object)]
pub struct Seed {
    entropy: Entropy,
}

fn entropy_error(error: derivation::DerivationError) -> KeyError {
    use derivation::DerivationError as E;
    match error {
        E::InvalidEntropyLength => KeyError::InvalidEntropy,
        E::InvalidWordCount => KeyError::InvalidWordCount,
        E::InvalidChecksum => KeyError::InvalidChecksum,
        E::IndexOutOfRange => KeyError::IndexOutOfRange,
        // An index that is not in the word list cannot come from the app's word picker.
        E::UnknownWord | E::Randomness | E::KeyDerivation => KeyError::Internal,
    }
}

#[uniffi::export]
impl Seed {
    #[uniffi::constructor]
    pub fn generate(word_count: WordCount) -> Result<Arc<Self>, KeyError> {
        guarded(|| {
            let count = match word_count {
                WordCount::Twelve => derivation::WordCount::Twelve,
                WordCount::TwentyFour => derivation::WordCount::TwentyFour,
            };
            let entropy = Entropy::generate(count).map_err(entropy_error)?;
            Ok(Arc::new(Self { entropy }))
        })
    }

    /// 16 or 32 bytes.
    #[uniffi::constructor]
    pub fn from_entropy(entropy: Vec<u8>) -> Result<Arc<Self>, KeyError> {
        guarded(|| {
            let entropy = Zeroizing::new(entropy);
            let entropy = Entropy::from_bytes(&entropy).map_err(entropy_error)?;
            Ok(Arc::new(Self { entropy }))
        })
    }

    /// 12 or 24 packed word indices, each below 2048, with a valid checksum.
    #[uniffi::constructor]
    pub fn from_word_indices(indices: Vec<u8>) -> Result<Arc<Self>, KeyError> {
        guarded(|| {
            let indices = Zeroizing::new(indices);
            let entropy = Entropy::from_word_indices(&indices).map_err(|error| match error {
                derivation::DerivationError::UnknownWord => KeyError::InvalidEntropy,
                other => entropy_error(other),
            })?;
            Ok(Arc::new(Self { entropy }))
        })
    }

    /// For the reveal and the three-word check during onboarding, before the seed is dropped.
    pub fn word_indices(&self) -> Vec<u8> {
        self.entropy.word_indices().to_vec()
    }
}

/// The BIP-39 English list, so native views and the core share one copy.
#[uniffi::export]
pub fn bip39_words() -> Vec<String> {
    derivation::word_list()
        .iter()
        .map(|word| (*word).to_owned())
        .collect()
}

/// Inner blobs; the native module applies the outer hardware wrap before storing.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Provisioned {
    /// 582 bytes.
    pub slot_a: Vec<u8>,
    /// 582 bytes, sealed under a discarded random key.
    pub slot_b: Vec<u8>,
    /// Sealed persona store.
    pub store_a: Vec<u8>,
    pub store_b: Vec<u8>,
    /// 32 bytes.
    pub install_salt: Vec<u8>,
    /// Union filter with 256 inserts from each slot.
    pub filter: Vec<u8>,
}

impl From<core::Provisioned> for Provisioned {
    fn from(provisioned: core::Provisioned) -> Self {
        Self {
            slot_a: provisioned.slot_a,
            slot_b: provisioned.slot_b,
            store_a: provisioned.store_a,
            store_b: provisioned.store_b,
            install_salt: provisioned.install_salt.to_vec(),
            filter: provisioned.filter,
        }
    }
}

/// Presence keys are the 65-byte SEC1 public keys of the per-slot presence keys: both present,
/// or both absent on a device without a screen lock; anything else is `InvalidPresenceKey`.
/// Draws the guardian entropy for slot A and seals its one-way derivative into slot B.
#[uniffi::export]
pub fn provision(
    seed: Arc<Seed>,
    password: Vec<u8>,
    params: KdfParams,
    presence_key_a: Option<Vec<u8>>,
    presence_key_b: Option<Vec<u8>>,
    hardware: Arc<dyn HardwareBinding>,
) -> Result<Provisioned, KeyError> {
    guarded(|| {
        let password = Zeroizing::new(password);
        Ok(core::provision(
            &seed.entropy,
            &password,
            &params.into(),
            presence_key_a.as_deref(),
            presence_key_b.as_deref(),
            &Native(hardware),
        )?
        .into())
    })
}

/// The text of the native password field as NFC UTF-8, for every call that takes a password.
/// The caller zeroes its own buffer; the returned bytes are its to zero after the call.
#[uniffi::export]
pub fn normalise_password(text: String) -> Vec<u8> {
    let text = Zeroizing::new(text);
    core::normalise(&text).to_vec()
}

/// The rule lines and strength meter of the native entry view when a password is chosen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct PasswordRules {
    /// 10 to 64 characters after NFC.
    pub length: bool,
    pub not_common: bool,
    pub not_repeated: bool,
    /// zxcvbn, 0 to 4.
    pub score: u8,
}

/// `InvalidPassword` for empty, oversized or non-UTF-8 input.
#[uniffi::export]
pub fn password_rules(password: Vec<u8>) -> Result<PasswordRules, KeyError> {
    guarded(|| {
        let password = Zeroizing::new(password);
        let rules = core::password_rules(&password)?;
        Ok(PasswordRules {
            length: rules.length,
            not_common: rules.not_common,
            not_repeated: rules.not_repeated,
            score: rules.score,
        })
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct PassphraseStrength {
    /// zxcvbn, 0 to 4.
    pub score: u8,
    /// At least 12 characters after NFC and a score of at least 3.
    pub acceptable: bool,
}

/// Invalid UTF-8 or more than 1,024 bytes scores 0 and is not acceptable.
#[uniffi::export]
pub fn passphrase_strength(passphrase: Vec<u8>) -> PassphraseStrength {
    let passphrase = Zeroizing::new(passphrase);
    let strength = core::passphrase_strength(&passphrase);
    PassphraseStrength {
        score: strength.score,
        acceptable: strength.acceptable,
    }
}

/// One decrypted backup section. Zeroized on drop.
#[derive(uniffi::Object)]
pub struct OpenedBackup {
    inner: core::OpenedBackup,
}

#[uniffi::export]
impl OpenedBackup {
    /// The wallet list the section was written with; `None` for a file from before lists were
    /// kept, which restores to the default list. A panic here also gives `None`: the default
    /// list holds fewer wallets, never a wrong one.
    pub fn wallet_list(&self) -> Option<Vec<u8>> {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.inner.wallet_list()))
            .unwrap_or(None)
    }
}

/// Runs both section key derivations to completion whatever the passphrase.
#[uniffi::export]
pub fn open_backup(file: Vec<u8>, passphrase: Vec<u8>) -> Result<Arc<OpenedBackup>, BackupError> {
    guarded(|| {
        let passphrase = Zeroizing::new(passphrase);
        let inner = core::open_backup(&file, &passphrase)?;
        Ok(Arc::new(OpenedBackup { inner }))
    })
}

/// Like `provision`, with the entropy, imported keys and lists from the backup. Slot A keeps
/// the backup section key and index, so later writes update the same file. The file carries
/// no guardian entropy, so fresh entropy is drawn; guardian words are restored on their own.
#[uniffi::export]
pub fn restore(
    backup: Arc<OpenedBackup>,
    password: Vec<u8>,
    params: KdfParams,
    presence_key_a: Option<Vec<u8>>,
    presence_key_b: Option<Vec<u8>>,
    hardware: Arc<dyn HardwareBinding>,
) -> Result<Provisioned, KeyError> {
    guarded(|| {
        let password = Zeroizing::new(password);
        Ok(core::restore(
            &backup.inner,
            &password,
            &params.into(),
            presence_key_a.as_deref(),
            presence_key_b.as_deref(),
            &Native(hardware),
        )?
        .into())
    })
}

/// Two Argon2id runs, two hardware derivations and two AEAD opens, whatever the password.
/// Check `Session::must_set_password` before anything else.
#[uniffi::export]
pub fn unlock(
    password: Vec<u8>,
    slot_a: Vec<u8>,
    slot_b: Vec<u8>,
    hardware: Arc<dyn HardwareBinding>,
) -> Result<Arc<Session>, UnlockError> {
    guarded(|| {
        let password = Zeroizing::new(password);
        let session = core::unlock(&password, &slot_a, &slot_b, &Native(hardware))?;
        Ok(Arc::new(Session::new(session)))
    })
}

/// Keys come from the two biometric blobs, unwrapped natively after one prompt.
#[uniffi::export]
pub fn unlock_with_keys(
    key_a: Vec<u8>,
    key_b: Vec<u8>,
    slot_a: Vec<u8>,
    slot_b: Vec<u8>,
) -> Result<Arc<Session>, UnlockError> {
    guarded(|| {
        let (key_a, key_b) = (Zeroizing::new(key_a), Zeroizing::new(key_b));
        let session = core::unlock_with_keys(&key_a, &key_b, &slot_a, &slot_b)?;
        Ok(Arc::new(Session::new(session)))
    })
}
