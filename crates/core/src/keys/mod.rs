//! Key storage for the two personas: slot blobs, persona stores, the PIN-to-key chain and the
//! encrypted backup file.
//!
//! Everything here is pure: the hardware half of the key derivation arrives through the
//! [`Hardware`] trait as an opaque result, and storage and the attempt counter belong to the
//! native module. Secret types zeroize on drop and implement neither `Debug`, `Display` nor
//! `Clone`.

mod aead;
pub mod backup;
mod common;
mod error;
pub mod filter;
mod hardware;
mod kdf;
mod pin;
mod provision;
mod session;
mod session_alerts;
mod slot;
mod store;

pub use backup::{
    BACKUP_FILE_LEN, OpenedBackup, PassphraseStrength, open_backup, passphrase_strength,
};
pub use error::{BackupError, KeyError, UnlockError};
pub use filter::{FilterEntry, FilterUpdate};
pub use hardware::{Hardware, HardwareError, HardwareKind, SlotId};
pub use kdf::{BACKUP_FLOOR, DEVICE_FLOOR, KdfParams, calibrate_backup_kdf, calibrate_kdf};
pub use pin::validate_pin;
pub use provision::{Provisioned, provision, restore, unlock, unlock_with_keys};
pub use session::{BackupWritten, Confirmation, ImportedKey, KeyImported, SealedPersona, Session};
pub use slot::{MAX_IMPORTED_KEYS, SLOT_BLOB_LEN, SlotMode};
pub use store::{STORE_BLOB_LEN, STORE_PLAINTEXT_LEN};

pub(crate) fn fill_random(buffer: &mut [u8]) -> Result<(), KeyError> {
    getrandom::fill(buffer).map_err(|_| KeyError::Internal)
}
