use super::hardware::HardwareError;

/// Failures of the key functions. Variants carry no secret data.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum KeyError {
    #[error("The entropy must be 16 or 32 bytes.")]
    InvalidEntropy,
    #[error("The password must be 1 to 256 bytes of UTF-8 text.")]
    InvalidPassword,
    #[error("The password must have 10 to 64 characters and not be a common one.")]
    WeakPassword,
    #[error("The password is wrong.")]
    WrongPin,
    #[error("Choose a different password.")]
    PasswordsEqual,
    #[error("The index is out of range.")]
    IndexOutOfRange,
    #[error("A recovery phrase has 12 or 24 words.")]
    InvalidWordCount,
    #[error("The recovery phrase checksum does not match.")]
    InvalidChecksum,
    #[error("The private key is not a valid secp256k1 key.")]
    InvalidKey,
    #[error("This key is already in the wallet.")]
    DuplicateKey,
    #[error("The wallet already holds the most imported keys it can.")]
    ImportSlotsFull,
    #[error("This key is one of the wallet's own accounts or guardian keys.")]
    OwnKey,
    #[error("Guardian words cannot be replaced while this wallet guards a vault.")]
    GuardingActive,
    #[error("The presence keys must both be valid P-256 public keys, or both absent.")]
    InvalidPresenceKey,
    #[error("The passphrase is too weak.")]
    WeakPassphrase,
    #[error("The passphrase is already in use.")]
    PassphraseInUse,
    #[error("The backup would not fit.")]
    BackupTooLarge,
    #[error("The device cannot provide the memory the key derivation needs.")]
    InsufficientMemory,
    #[error("The device security hardware failed.")]
    Hardware,
    #[error("This is not available here.")]
    NotAvailable,
    #[error("The key derivation parameters are outside the allowed range.")]
    InvalidParams,
    #[error("The stored data cannot be read.")]
    Corrupted,
    #[error("The persona data does not fit its store.")]
    StoreTooLarge,
    #[error("Internal error.")]
    Internal,
}

impl From<HardwareError> for KeyError {
    fn from(_: HardwareError) -> Self {
        Self::Hardware
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum UnlockError {
    #[error("The password is wrong.")]
    WrongPin,
    #[error("The stored data cannot be read.")]
    Corrupted,
    #[error("The stored data comes from a newer version.")]
    UnsupportedVersion,
    #[error("The device security hardware failed.")]
    Hardware,
    #[error("Internal error.")]
    Internal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum BackupError {
    /// A wrong passphrase, tampering, an unknown version and out-of-range parameters all look
    /// alike, so the error says nothing an attacker can use.
    #[error("The backup cannot be opened.")]
    Unreadable,
    #[error("The device cannot provide the memory the key derivation needs.")]
    InsufficientMemory,
    #[error("Internal error.")]
    Internal,
}
