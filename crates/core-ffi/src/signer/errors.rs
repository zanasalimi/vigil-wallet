use vigil_core::keys as core;

use crate::guard::Internal;

/// Variants carry no secret data and have fixed messages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum KeyError {
    #[error("the entropy must be 16 or 32 bytes")]
    InvalidEntropy,
    #[error("the password must be 1 to 256 bytes of UTF-8 text")]
    InvalidPassword,
    #[error("the password must have 10 to 64 characters and not be a common one")]
    WeakPassword,
    #[error("the password is wrong")]
    WrongPin,
    #[error("choose a different password")]
    PasswordsEqual,
    #[error("the index is out of range")]
    IndexOutOfRange,
    #[error("a recovery phrase has 12 or 24 words")]
    InvalidWordCount,
    #[error("the recovery phrase checksum does not match")]
    InvalidChecksum,
    #[error("the private key is not valid")]
    InvalidKey,
    #[error("this key is already in the wallet")]
    DuplicateKey,
    #[error("the wallet holds the most imported keys it can")]
    ImportSlotsFull,
    #[error("this key is one of the wallet's own accounts or guardian keys")]
    OwnKey,
    #[error("guardian words cannot be replaced while this wallet guards a vault")]
    GuardingActive,
    #[error("the presence keys are invalid")]
    InvalidPresenceKey,
    #[error("the passphrase is too weak")]
    WeakPassphrase,
    #[error("the passphrase is already in use")]
    PassphraseInUse,
    #[error("the backup would not fit")]
    BackupTooLarge,
    #[error("the device cannot provide the memory the key derivation needs")]
    InsufficientMemory,
    #[error("the device security hardware failed")]
    Hardware,
    #[error("the session is locked")]
    Locked,
    #[error("this is not available here")]
    NotAvailable,
    #[error("internal error")]
    Internal,
}

impl Internal for KeyError {
    fn internal() -> Self {
        Self::Internal
    }
}

impl From<core::KeyError> for KeyError {
    fn from(error: core::KeyError) -> Self {
        match error {
            core::KeyError::InvalidEntropy => Self::InvalidEntropy,
            core::KeyError::InvalidPassword => Self::InvalidPassword,
            core::KeyError::WeakPassword => Self::WeakPassword,
            core::KeyError::WrongPin => Self::WrongPin,
            core::KeyError::PasswordsEqual => Self::PasswordsEqual,
            core::KeyError::IndexOutOfRange => Self::IndexOutOfRange,
            core::KeyError::InvalidWordCount => Self::InvalidWordCount,
            core::KeyError::InvalidChecksum => Self::InvalidChecksum,
            core::KeyError::InvalidKey => Self::InvalidKey,
            core::KeyError::DuplicateKey => Self::DuplicateKey,
            core::KeyError::ImportSlotsFull => Self::ImportSlotsFull,
            core::KeyError::OwnKey => Self::OwnKey,
            core::KeyError::GuardingActive => Self::GuardingActive,
            core::KeyError::InvalidPresenceKey => Self::InvalidPresenceKey,
            core::KeyError::WeakPassphrase => Self::WeakPassphrase,
            core::KeyError::PassphraseInUse => Self::PassphraseInUse,
            core::KeyError::BackupTooLarge => Self::BackupTooLarge,
            core::KeyError::InsufficientMemory => Self::InsufficientMemory,
            core::KeyError::Hardware => Self::Hardware,
            core::KeyError::NotAvailable => Self::NotAvailable,
            // The app cannot act on these; they mean a bug or damaged storage.
            core::KeyError::InvalidParams
            | core::KeyError::Corrupted
            | core::KeyError::StoreTooLarge
            | core::KeyError::Internal => Self::Internal,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum UnlockError {
    #[error("the password is wrong")]
    WrongPin,
    #[error("the stored data cannot be read")]
    Corrupted,
    #[error("the stored data comes from a newer version")]
    UnsupportedVersion,
    #[error("the device security hardware failed")]
    Hardware,
    #[error("internal error")]
    Internal,
}

impl Internal for UnlockError {
    fn internal() -> Self {
        Self::Internal
    }
}

impl From<core::UnlockError> for UnlockError {
    fn from(error: core::UnlockError) -> Self {
        match error {
            core::UnlockError::WrongPin => Self::WrongPin,
            core::UnlockError::Corrupted => Self::Corrupted,
            core::UnlockError::UnsupportedVersion => Self::UnsupportedVersion,
            core::UnlockError::Hardware => Self::Hardware,
            core::UnlockError::Internal => Self::Internal,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum BackupError {
    /// A wrong passphrase, tampering, an unknown version and out-of-range parameters all look
    /// alike.
    #[error("the backup cannot be opened")]
    Unreadable,
    #[error("the device cannot provide the memory the key derivation needs")]
    InsufficientMemory,
    #[error("internal error")]
    Internal,
}

impl Internal for BackupError {
    fn internal() -> Self {
        Self::Internal
    }
}

impl From<core::BackupError> for BackupError {
    fn from(error: core::BackupError) -> Self {
        match error {
            core::BackupError::Unreadable => Self::Unreadable,
            core::BackupError::InsufficientMemory => Self::InsufficientMemory,
            core::BackupError::Internal => Self::Internal,
        }
    }
}
