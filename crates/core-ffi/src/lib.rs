//! uniffi exports of `vigil-core`. Every exported function validates its arguments, catches
//! panics and maps them to `Internal`, so a bug fails closed instead of unwinding into the app.

#![deny(unsafe_code)]

use std::sync::RwLock;
use std::time::{SystemTime, UNIX_EPOCH};

use vigil_core::input::walletconnect::{self as pairing, PairingError};
use vigil_core::signed_response::{self as core, Binding};

mod alerts;
mod frame;
mod guard;
mod policy;
mod request;
mod vault;

pub use alerts::*;
pub use frame::*;
use guard::guarded;
pub use policy::*;
pub use request::{CanonicalRequest, RequestError, RequestParts, canonical_request, solve_pow};
pub use vault::*;

#[cfg(feature = "signer")]
mod signer;
#[cfg(feature = "signer")]
pub use signer::*;

#[cfg(feature = "signer")]
mod dev_fixtures;
#[cfg(feature = "signer")]
pub use dev_fixtures::{DevFixture, dev_fixtures};

// The scaffolding defines the C ABI entry points, which are `unsafe` by nature. This is the
// only place the crate allows it; hand-written code stays under `deny(unsafe_code)`.
#[allow(
    unsafe_code,
    reason = "uniffi scaffolding exports extern \"C\" functions"
)]
mod scaffolding {
    uniffi::setup_scaffolding!("vigil_core_ffi");
}
pub use scaffolding::*;

const MAX_ENVELOPE_LEN: usize = 1024 * 1024;

/// Lets the release gate recognise a development build even when the optimiser has not kept
/// the development key as one run of bytes.
#[cfg(feature = "dev-key")]
#[used]
static DEV_BUILD_MARKER: [u8; 27] = *b"VIGIL-DEVELOPMENT-KEY-BUILD";

/// The process-wide server trust anchor. Only native code can replace it.
static TRUST_ANCHOR: RwLock<Option<core::TrustAnchor>> = RwLock::new(None);

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum VerifyError {
    #[error("no trust anchor is installed")]
    NoTrustAnchor,
    #[error("the response is not a well-formed signed envelope")]
    Malformed,
    #[error("the response uses an unsupported payload version")]
    UnsupportedVersion,
    #[error("the response is signed by a key that is not trusted")]
    UnknownKey,
    #[error("the response is signed by a key past its validity")]
    KeyExpired,
    #[error("the response signature does not match")]
    BadSignature,
    #[error("the response is bound to another chain")]
    BindingMismatch,
    #[error("the response was computed at an older block than required")]
    StaleBlock,
    #[error("the response validity window is invalid")]
    ValidityTooLong,
    #[error("the response is not valid yet")]
    NotYetValid,
    #[error("the response has expired")]
    Expired,
    #[error("internal error")]
    Internal,
}

impl From<core::VerifyError> for VerifyError {
    fn from(error: core::VerifyError) -> Self {
        match error {
            core::VerifyError::Malformed => Self::Malformed,
            core::VerifyError::UnsupportedVersion => Self::UnsupportedVersion,
            core::VerifyError::UnknownKey => Self::UnknownKey,
            core::VerifyError::KeyExpired => Self::KeyExpired,
            core::VerifyError::BadSignature => Self::BadSignature,
            core::VerifyError::BindingMismatch => Self::BindingMismatch,
            core::VerifyError::StaleBlock => Self::StaleBlock,
            core::VerifyError::ValidityTooLong => Self::ValidityTooLong,
            core::VerifyError::NotYetValid => Self::NotYetValid,
            core::VerifyError::Expired => Self::Expired,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ResponseBinding {
    ChainIndependent,
    Chain { chain_id: u64, min_block: u64 },
}

impl From<ResponseBinding> for Binding {
    fn from(binding: ResponseBinding) -> Self {
        match binding {
            ResponseBinding::ChainIndependent => Self::ChainIndependent,
            ResponseBinding::Chain {
                chain_id,
                min_block,
            } => Self::Chain {
                chain_id,
                min_block,
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VerifiedResponse {
    pub body: Vec<u8>,
    pub kid: String,
    pub chain_id: u64,
    pub block_number: u64,
    pub issued_at: u64,
    pub expires_at: u64,
}

/// Verifies a signed response against the natively installed trust anchor and the system
/// clock. `chain_time` (newest block timestamp from the app's RPCs) can only move `now`
/// forward. For display only: nothing that gates signing depends on this call.
#[uniffi::export]
pub fn verify_signed_response(
    envelope: Vec<u8>,
    request_hash: Vec<u8>,
    binding: ResponseBinding,
    chain_time: Option<u64>,
) -> Result<VerifiedResponse, VerifyError> {
    guarded(move || {
        if envelope.len() > MAX_ENVELOPE_LEN || request_hash.len() != 32 {
            return Err(VerifyError::Malformed);
        }
        let system_now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| VerifyError::Internal)?
            .as_secs();
        let now = core::effective_now(system_now, chain_time);
        let anchor = TRUST_ANCHOR.read().map_err(|_| VerifyError::Internal)?;
        let anchor = anchor.as_ref().ok_or(VerifyError::NoTrustAnchor)?;
        let verified = core::verify(&envelope, &request_hash, &binding.into(), anchor, now)?;
        Ok(VerifiedResponse {
            body: verified.body,
            kid: verified.kid,
            chain_id: verified.header.chain_id,
            block_number: verified.header.block_number,
            issued_at: verified.header.issued_at,
            expires_at: verified.header.expires_at,
        })
    })
}

/// The app's own cap on a pairing link, tighter than the parser's, because real links are
/// about 200 characters and anything longer is not one.
const MAX_PAIRING_LINK_LEN: usize = 512;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum PairingUriError {
    #[error("not a WalletConnect link Vigil can use")]
    Invalid,
    #[error("the pairing link has expired")]
    Expired,
    #[error("internal error")]
    Internal,
}

/// What JavaScript learns from a pairing link. The symmetric key stays in the link itself:
/// the WalletConnect client reads it from the string, and this record never carries it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CheckedPairing {
    /// Lowercase hex of the 32-byte pairing topic.
    pub topic: String,
}

/// Validates a `wc:` pairing link with the strict core parser and the system clock. Only
/// version 2 on the `irn` relay is accepted.
#[uniffi::export]
pub fn check_pairing_uri(uri: String) -> Result<CheckedPairing, PairingUriError> {
    guarded(move || {
        if uri.len() > MAX_PAIRING_LINK_LEN {
            return Err(PairingUriError::Invalid);
        }
        let parsed = pairing::parse(&uri).map_err(|_: PairingError| PairingUriError::Invalid)?;
        if parsed.relay_protocol != "irn" {
            return Err(PairingUriError::Invalid);
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| PairingUriError::Internal)?
            .as_secs();
        if parsed.is_expired_at(now) {
            return Err(PairingUriError::Expired);
        }
        Ok(CheckedPairing {
            topic: parsed
                .topic
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
        })
    })
}

#[cfg(feature = "signer")]
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum TrustAnchor {
    /// Keys compiled into `vigil-core`.
    Bundled,
    /// A 32-byte Ed25519 key the user confirmed in the native custom-backend flow.
    Custom { public_key: Vec<u8> },
}

/// Replaces the process-wide trust anchor. An invalid custom key leaves the current anchor in
/// place.
#[cfg(feature = "signer")]
#[uniffi::export]
pub fn install_trust_anchor(anchor: TrustAnchor) -> Result<(), VerifyError> {
    guarded(move || {
        let anchor = match anchor {
            TrustAnchor::Bundled => core::TrustAnchor::bundled(),
            TrustAnchor::Custom { public_key } => core::TrustAnchor::custom(&public_key)?,
        };
        *TRUST_ANCHOR.write().map_err(|_| VerifyError::Internal)? = Some(anchor);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_panic_becomes_internal() {
        let result: Result<(), VerifyError> = guarded(|| panic!("boom"));
        assert_eq!(result, Err(VerifyError::Internal));
    }
}
