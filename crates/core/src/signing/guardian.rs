//! What a guardian install may sign, and the pairing signer of an install.
//!
//! A guardian phone exists to approve Safe transactions and to send `cancel` through its
//! vault's canceller. Anything else it is asked to sign is refused here, before the policy
//! layer is consulted, so no sheet, verdict or caller can widen it. Its decoy persona refuses
//! everything: it has no vault, so it has nothing it could legitimately sign.

use alloy_primitives::{U256, keccak256};
use k256::ecdsa::SigningKey;

use super::sign_digest;
use crate::decode::transaction_fields;
use crate::keys::{KeyError, Session, SlotId, SlotMode};
use crate::pairing::{PairError, PairRole, PairSigner};
use crate::policy::{SignRequest, Signer};

/// `cancel(uint256)` with its one argument.
const CANCEL_CALL_LEN: usize = 4 + 32;

fn is_cancel_call(raw: &[u8]) -> bool {
    let Ok(fields) = transaction_fields(raw) else {
        return false;
    };
    let selector = keccak256("cancel(uint256)");
    fields.to.is_some()
        && fields.value == U256::ZERO
        && !fields.has_authorizations
        && fields.data.len() == CANCEL_CALL_LEN
        && fields.data.get(..4) == selector.get(..4)
}

fn guardian_allows(request: &SignRequest) -> bool {
    if request.signer() != (Signer::Derived { index: 0 }) {
        return false;
    }
    match request {
        // Whether the Safe is one this phone is paired with is for the policy to judge.
        SignRequest::SafeTx { .. } => true,
        SignRequest::Transaction { tx, .. } => is_cancel_call(tx),
        SignRequest::PersonalMessage { .. }
        | SignRequest::TypedData { .. }
        | SignRequest::VaultCreate { .. } => false,
    }
}

impl Session {
    pub(super) fn may_sign(&self, request: &SignRequest) -> bool {
        match self.mode() {
            SlotMode::Wallet => true,
            SlotMode::Guardian => self.slot() == SlotId::A && guardian_allows(request),
        }
    }

    /// The signer for one pairing in `role`. A wallet takes the main part, a guardian's real
    /// persona the guardian part, with its only key; a guardian's decoy takes none. The returned
    /// signer is for [`crate::pairing::Pairing`] alone and signs nothing a caller chooses.
    ///
    /// # Errors
    ///
    /// `NotAvailable` when this install cannot take that part.
    pub fn pairing_signer(
        &self,
        role: PairRole,
        account: u32,
    ) -> Result<SessionPairSigner<'_>, PairError> {
        let allowed = match (self.mode(), role) {
            (SlotMode::Wallet, PairRole::Main) => true,
            (SlotMode::Guardian, PairRole::Guardian) => self.slot() == SlotId::A && account == 0,
            _ => false,
        };
        if !allowed {
            return Err(PairError::NotAvailable);
        }
        Ok(SessionPairSigner {
            session: self,
            account,
        })
    }
}

pub struct SessionPairSigner<'a> {
    session: &'a Session,
    account: u32,
}

impl SessionPairSigner<'_> {
    fn key(&self) -> Result<zeroize::Zeroizing<[u8; 32]>, PairError> {
        self.session
            .signer_key(Signer::Derived {
                index: self.account,
            })
            .map_err(|_: KeyError| PairError::NotAvailable)
    }
}

impl PairSigner for SessionPairSigner<'_> {
    fn public_key(&self) -> Result<[u8; 33], PairError> {
        let key = self.key()?;
        let signing = SigningKey::from_slice(&*key).map_err(|_| PairError::NotAvailable)?;
        signing
            .verifying_key()
            .to_sec1_point(true)
            .as_bytes()
            .try_into()
            .map_err(|_| PairError::NotAvailable)
    }

    fn sign(&self, digest: &[u8; 32]) -> Result<[u8; 65], PairError> {
        sign_digest(&*self.key()?, digest).map_err(|_| PairError::NotAvailable)
    }
}
