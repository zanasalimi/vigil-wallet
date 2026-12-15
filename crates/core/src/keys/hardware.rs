use zeroize::Zeroizing;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SlotId {
    A,
    B,
}

impl SlotId {
    pub fn letter(self) -> u8 {
        match self {
            Self::A => b'A',
            Self::B => b'B',
        }
    }

    pub fn other(self) -> Self {
        match self {
            Self::A => Self::B,
            Self::B => Self::A,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HardwareKind {
    /// Android: the input is 32 bytes and the result is HMAC-SHA256 under Keystore key
    /// `kek.<slot>`.
    Hmac,
    /// iOS: the input is a 65-byte SEC1 point and the result is the 32-byte ECDH x-coordinate
    /// with Secure Enclave key `kek.<slot>`.
    Ecdh,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum HardwareError {
    #[error("The hardware key is unavailable.")]
    Unavailable,
    #[error("The hardware key was invalidated.")]
    Invalidated,
    #[error("The hardware operation failed.")]
    Failed,
}

/// The device's hardware-bound half of the password-to-key chain. Implemented natively; Rust never
/// sees the keys, only each operation's output.
pub trait Hardware: Send + Sync {
    fn kind(&self) -> HardwareKind;
    fn derive(&self, slot: SlotId, input: &[u8]) -> Result<Zeroizing<Vec<u8>>, HardwareError>;
}
