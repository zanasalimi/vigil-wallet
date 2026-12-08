use std::sync::Arc;

use vigil_core::keys as core;
use zeroize::Zeroizing;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SlotId {
    A,
    B,
}

impl From<SlotId> for core::SlotId {
    fn from(slot: SlotId) -> Self {
        match slot {
            SlotId::A => Self::A,
            SlotId::B => Self::B,
        }
    }
}

impl From<core::SlotId> for SlotId {
    fn from(slot: core::SlotId) -> Self {
        match slot {
            core::SlotId::A => Self::A,
            core::SlotId::B => Self::B,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum HardwareKind {
    /// Android: the input is 32 bytes and the result is HMAC-SHA256 under Keystore key
    /// `kek.<slot>`.
    Hmac,
    /// iOS: the input is a 65-byte SEC1 point and the result is the 32-byte ECDH x-coordinate
    /// with Secure Enclave key `kek.<slot>`.
    Ecdh,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum HardwareError {
    #[error("the hardware key is unavailable")]
    Unavailable,
    #[error("the hardware key was invalidated")]
    Invalidated,
    #[error("the hardware operation failed")]
    Failed,
}

/// A native exception that is not a `HardwareError` is a failed operation.
impl From<uniffi::UnexpectedUniFFICallbackError> for HardwareError {
    fn from(_: uniffi::UnexpectedUniFFICallbackError) -> Self {
        Self::Failed
    }
}

/// Implemented in Kotlin and Swift; called by Rust during key derivation.
#[uniffi::export(with_foreign)]
pub trait HardwareBinding: Send + Sync {
    fn kind(&self) -> HardwareKind;
    fn derive(&self, slot: SlotId, input: Vec<u8>) -> Result<Vec<u8>, HardwareError>;
}

/// Lets the core call native code without knowing about uniffi.
pub(super) struct Native(pub Arc<dyn HardwareBinding>);

impl core::Hardware for Native {
    fn kind(&self) -> core::HardwareKind {
        match self.0.kind() {
            HardwareKind::Hmac => core::HardwareKind::Hmac,
            HardwareKind::Ecdh => core::HardwareKind::Ecdh,
        }
    }

    fn derive(
        &self,
        slot: core::SlotId,
        input: &[u8],
    ) -> Result<Zeroizing<Vec<u8>>, core::HardwareError> {
        self.0
            .derive(slot.into(), input.to_vec())
            .map(Zeroizing::new)
            .map_err(|error| match error {
                HardwareError::Unavailable => core::HardwareError::Unavailable,
                HardwareError::Invalidated => core::HardwareError::Invalidated,
                HardwareError::Failed => core::HardwareError::Failed,
            })
    }
}
