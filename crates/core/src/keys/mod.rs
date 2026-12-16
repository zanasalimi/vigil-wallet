//! Key storage for the two personas: slot blobs, persona stores, the password-to-key chain and the
//! encrypted backup file.
//!
//! Everything here is pure: the hardware half of the key derivation arrives through the
//! [`Hardware`] trait as an opaque result, and storage and the attempt counter belong to the
//! native module. Secret types zeroize on drop and implement neither `Debug`, `Display` nor
//! `Clone`.

mod aead;
mod attempts;
pub mod backup;
mod common;
mod error;
pub mod filter;
mod guardian;
mod hardware;
mod kdf;
mod password;
mod provision;
mod session;
mod session_alerts;
mod session_guardian;
mod session_wallets;
mod slot;
mod store;

pub use crate::pairing::{GUARDIAN_KEYS, GuardianKey};
pub use attempts::{
    ATTEMPT_STATE_LEN, AttemptState, BIOMETRIC_FAILURES, Clock, PASSWORD_INTERVAL_SECS,
};
pub use backup::{
    BACKUP_FILE_LEN, OpenedBackup, PassphraseStrength, open_backup, passphrase_strength,
};
pub use error::{BackupError, KeyError, UnlockError};
pub use filter::{FilterEntry, FilterUpdate};
pub use guardian::{GuardianEntropy, GuardingBook};
pub use hardware::{Hardware, HardwareError, HardwareKind, SlotId};
pub use kdf::{BACKUP_FLOOR, DEVICE_FLOOR, KdfParams, calibrate_backup_kdf, calibrate_kdf};
pub use password::{
    FREE_ATTEMPTS, PASSWORD_MAX_BYTES, PASSWORD_MAX_CHARS, PASSWORD_MIN_CHARS, PasswordRules,
    normalise, password_rules, validate_for_open, validate_for_set,
};
pub use provision::{Provisioned, provision, restore, unlock, unlock_with_keys};
pub use session::{BackupWritten, Confirmation, ImportedKey, KeyImported, SealedPersona, Session};
pub use session_guardian::RecoveredGuardian;
pub use slot::{AccountZero, MAX_IMPORTED_KEYS, SLOT_BLOB_LEN};
pub use store::{STORE_BLOB_LEN, STORE_PLAINTEXT_LEN};

pub(crate) fn fill_random(buffer: &mut [u8]) -> Result<(), KeyError> {
    getrandom::fill(buffer).map_err(|_| KeyError::Internal)
}
