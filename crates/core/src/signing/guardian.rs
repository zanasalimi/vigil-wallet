//! What a guardian install may sign, and the pairing signer of an install.
//!
//! A guardian phone exists to approve Safe transactions of its paired vaults and to send
//! `cancel` through their cancellers.
//! Anything else it is asked to sign is refused here, before the policy
//! layer is consulted, so no sheet, verdict or caller can widen it. Its decoy persona refuses
//! everything: it has no vault, so it has nothing it could legitimately sign.

use alloy_primitives::{Address, U256, keccak256};
use k256::ecdsa::SigningKey;

use super::sign_digest;
use crate::decode::transaction_fields;
use crate::keys::{KeyError, Session, SlotId, SlotMode};
use crate::pairing::{PairError, PairRole, PairSigner};
use crate::policy::{SignRequest, Signer, VaultRef};

/// `cancel(uint256)` with its one argument.
const CANCEL_CALL_LEN: usize = 4 + 32;

/// The fields of a call to a canceller of one of `vaults`, on the chain the transaction is
/// for, if that is what `raw` is.
fn cancel_call_to_paired(raw: &[u8], vaults: &[VaultRef]) -> Option<bool> {
    let fields = transaction_fields(raw).ok()?;
    let to = fields.to?;
    if !vaults
        .iter()
        .any(|vault| vault.chain_id == fields.chain_id && vault.canceller == to)
    {
        return None;
    }
    let selector = keccak256("cancel(uint256)");
    Some(
        fields.value == U256::ZERO
            && !fields.has_authorizations
            && fields.data.len() == CANCEL_CALL_LEN
            && fields.data.get(..4) == selector.get(..4),
    )
}

/// `own` is this install's address. A vault that records another guardian, or none, is not
/// one this install guards, whatever the app says it is paired for.
fn guardian_allows(request: &SignRequest, vaults: &[VaultRef], own: Address) -> bool {
    let guarded: Vec<VaultRef> = vaults
        .iter()
        .filter(|vault| vault.guardian == own)
        .copied()
        .collect();
    let vaults = guarded.as_slice();
    match request {
        SignRequest::SafeTx { tx, .. } => vaults
            .iter()
            .any(|vault| vault.chain_id == tx.chain_id && vault.safe == tx.safe),
        SignRequest::Transaction { tx, .. } => cancel_call_to_paired(tx, vaults) == Some(true),
        SignRequest::PersonalMessage { .. }
        | SignRequest::TypedData { .. }
        | SignRequest::VaultCreate { .. } => false,
    }
}

/// Only a guardian calls a canceller, so a wallet that is asked to is being used against its
/// own vault.
fn wallet_allows(request: &SignRequest, vaults: &[VaultRef]) -> bool {
    match request {
        SignRequest::Transaction { tx, .. } => cancel_call_to_paired(tx, vaults).is_none(),
        _ => true,
    }
}

impl Session {
    /// A guardian install signs with its own first key only; a wallet with any of its keys.
    pub(super) fn may_use(&self, signer: Signer) -> bool {
        match self.mode() {
            SlotMode::Wallet => true,
            SlotMode::Guardian => {
                self.slot() == SlotId::A && signer == (Signer::Derived { index: 0 })
            }
        }
    }

    pub(super) fn may_sign(
        &self,
        request: &SignRequest,
        vaults: &[VaultRef],
        own: Address,
    ) -> bool {
        match self.mode() {
            SlotMode::Wallet => wallet_allows(request, vaults),
            SlotMode::Guardian => {
                self.may_use(request.signer()) && guardian_allows(request, vaults, own)
            }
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
