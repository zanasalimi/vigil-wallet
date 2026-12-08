//! Signing: the secp256k1 signatures themselves, the request digest, and the gate that releases
//! a signature only for the exact sheet the user confirmed.
//!
//! The sheet comes from the policy layer, which this module does not know. It reaches `sign`
//! through [`ConfirmGate`]: given the request and the signer's address, the gate rebuilds
//! the confirmation digest from scratch, or refuses.

mod digest;
mod eth;

pub use digest::{RequestKind, signing_digest};
pub use eth::{SignatureError, address_of, sign_personal_message, sign_transaction};

use alloy_primitives::Address;
use p256::ecdsa::{
    Signature as PresenceSignature, VerifyingKey as PresenceKey, signature::Verifier,
};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use crate::keys::{Confirmation, Hardware, KeyError, Session};

/// Which key signs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signer {
    /// `m/44'/60'/0'/0/index`, index below 2^31.
    Derived { index: u32 },
    /// A key imported into slot `slot`, 0 to 7.
    Imported { slot: u8 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignRequest<'a> {
    /// Unsigned EIP-2718 or EIP-155 legacy encoding.
    Transaction {
        signer: Signer,
        chain_id: u64,
        tx: &'a [u8],
    },
    PersonalMessage {
        signer: Signer,
        chain_id: u64,
        message: &'a [u8],
    },
    /// Not signable until typed-data signing ships.
    TypedData {
        signer: Signer,
        chain_id: u64,
        json: &'a [u8],
    },
}

impl SignRequest<'_> {
    pub fn signer(&self) -> Signer {
        match self {
            Self::Transaction { signer, .. }
            | Self::PersonalMessage { signer, .. }
            | Self::TypedData { signer, .. } => *signer,
        }
    }

    pub fn chain_id(&self) -> u64 {
        match self {
            Self::Transaction { chain_id, .. }
            | Self::PersonalMessage { chain_id, .. }
            | Self::TypedData { chain_id, .. } => *chain_id,
        }
    }

    pub fn kind(&self) -> RequestKind {
        match self {
            Self::Transaction { .. } => RequestKind::Transaction,
            Self::PersonalMessage { .. } => RequestKind::PersonalMessage,
            Self::TypedData { .. } => RequestKind::TypedData,
        }
    }

    fn payload(&self) -> &[u8] {
        match self {
            Self::Transaction { tx, .. } => tx,
            Self::PersonalMessage { message, .. } => message,
            Self::TypedData { json, .. } => json,
        }
    }

    /// See [`signing_digest`].
    pub fn digest(&self) -> [u8; 32] {
        signing_digest(self.kind(), self.chain_id(), self.payload())
    }
}

/// Rebuilds the confirmation digest for a request, as the policy layer sees it now. Refusals
/// and blocked outcomes come back as `Denied` and stop signing.
pub trait ConfirmGate {
    type Denied;

    fn confirm_digest(
        &self,
        request: &SignRequest<'_>,
        signer: Address,
    ) -> Result<[u8; 32], Self::Denied>;
}

#[derive(Debug, PartialEq, Eq)]
pub enum SignFailure<D> {
    /// The gate refused or blocked the request.
    Denied(D),
    /// The rebuilt confirmation digest differs from the confirmed one, or the confirmation
    /// does not verify. A wrong PIN lands here too.
    ConfirmationInvalid,
    Key(KeyError),
    Signature(SignatureError),
    /// Typed data has no signing path yet.
    Unsupported,
}

const CONFIRM_PREFIX: &[u8] = b"VIGIL-CONFIRM-V1\n";

impl Session {
    fn signer_key(&self, signer: Signer) -> Result<Zeroizing<[u8; 32]>, KeyError> {
        match signer {
            Signer::Derived { index } => self
                .entropy()?
                .wallet()
                .private_key(index)
                .map_err(|_| KeyError::IndexOutOfRange),
            Signer::Imported { slot } => self
                .contents
                .imported
                .get(usize::from(slot))
                .and_then(Option::as_ref)
                .map(|key| Zeroizing::new(**key))
                .ok_or(KeyError::IndexOutOfRange),
        }
    }

    fn confirmation_valid(
        &self,
        confirm_digest: &[u8; 32],
        confirmation: &Confirmation,
        hardware: &dyn Hardware,
    ) -> bool {
        match confirmation {
            Confirmation::Pin { pin } => self.check_pin(pin, hardware).is_ok(),
            Confirmation::Presence { signature } => {
                let Some(key) = self.contents.presence_key else {
                    return false;
                };
                let (Ok(key), Ok(signature)) = (
                    PresenceKey::from_sec1_bytes(&key),
                    PresenceSignature::from_der(signature),
                ) else {
                    return false;
                };
                let mut message = CONFIRM_PREFIX.to_vec();
                message.extend_from_slice(confirm_digest);
                // Platform keystores do not normalise `s`, and a high `s` is not a forgery.
                key.verify(&message, &signature.normalize_s()).is_ok()
                    || key.verify(&message, &signature).is_ok()
            }
        }
    }

    /// Rebuilds the sheet through `gate`, requires its confirmation digest to equal
    /// `confirmed`, verifies the confirmation and only then signs. Returns the signed
    /// transaction, or the 65-byte `personal_sign` signature.
    pub fn sign<G: ConfirmGate>(
        &self,
        request: &SignRequest<'_>,
        gate: &G,
        confirmed: &[u8],
        confirmation: &Confirmation,
        hardware: &dyn Hardware,
    ) -> Result<Vec<u8>, SignFailure<G::Denied>> {
        let key = self
            .signer_key(request.signer())
            .map_err(SignFailure::Key)?;
        let address = address_of(&key).map_err(SignFailure::Key)?;
        let rebuilt = gate
            .confirm_digest(request, address)
            .map_err(SignFailure::Denied)?;
        if !bool::from(rebuilt.as_slice().ct_eq(confirmed)) {
            return Err(SignFailure::ConfirmationInvalid);
        }
        if !self.confirmation_valid(&rebuilt, confirmation, hardware) {
            return Err(SignFailure::ConfirmationInvalid);
        }
        match request {
            SignRequest::Transaction { chain_id, tx, .. } => {
                sign_transaction(&key, *chain_id, tx).map_err(SignFailure::Signature)
            }
            SignRequest::PersonalMessage { message, .. } => sign_personal_message(&key, message)
                .map(|signature| signature.to_vec())
                .map_err(SignFailure::Signature),
            SignRequest::TypedData { .. } => Err(SignFailure::Unsupported),
        }
    }
}
