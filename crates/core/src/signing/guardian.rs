//! What the generic signing path refuses because of guarding, and the pairing signer.
//!
//! The generic path (`prepare` and `sign`, used by dapps and by the wallet's own sends) signs
//! with wallet accounts and imported keys only, so it can never produce a guardian signature.
//! On top of that it refuses the reserved legacy guardian account, any call to a paired
//! canceller and a Safe transaction for a paired vault that this account does not own.

use alloy_primitives::{Address, U256, keccak256};
use k256::ecdsa::SigningKey;

use super::{SignFailure, sign_digest};
use crate::decode::transaction_fields;
use crate::keys::{GuardianKey, KeyError, Session};
use crate::pairing::{PairError, PairSigner};
use crate::policy::{SignRequest, Signer, VaultRef};
use crate::signing::address_of;

/// `cancel(uint256)` with its one argument.
const CANCEL_CALL_LEN: usize = 4 + 32;

/// Whether `raw` is exactly a `cancel` call to the canceller of one of `vaults` on the chain
/// the transaction is for; `None` when it is no call to a paired canceller at all.
pub(crate) fn cancel_call_to_paired(raw: &[u8], vaults: &[VaultRef]) -> Option<bool> {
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

impl Session {
    /// Refuses the generic path's signer before any key is opened.
    pub(super) fn may_use<D>(&self, signer: Signer) -> Result<(), SignFailure<D>> {
        if self.reserves_account_zero() && signer == (Signer::Derived { index: 0 }) {
            return Err(SignFailure::AccountReserved);
        }
        Ok(())
    }

    /// `own` is the signer's address. Only a guardian calls a canceller, and it does so
    /// through its own entry point, so the generic path asked to is being used against a
    /// vault. A paired vault's Safe transaction is its owner's to sign, never its guardian's.
    pub(super) fn may_sign<D>(
        &self,
        request: &SignRequest,
        vaults: &[VaultRef],
        own: Address,
    ) -> Result<(), SignFailure<D>> {
        match request {
            SignRequest::Transaction { tx, .. } if cancel_call_to_paired(tx, vaults).is_some() => {
                Err(SignFailure::NotPaired)
            }
            SignRequest::SafeTx { tx, .. } => {
                let paired = vaults
                    .iter()
                    .filter(|vault| vault.chain_id == tx.chain_id && vault.safe == tx.safe);
                if paired.clone().next().is_some()
                    && !paired.into_iter().any(|vault| vault.owner == own)
                {
                    return Err(SignFailure::NotVaultOwner);
                }
                Ok(())
            }
            _ => Ok(()),
        }
    }

    /// The signer for one pairing. The main phone's part uses a wallet account, never the
    /// reserved one; the guardian's part uses a guardian key. The returned signer is for
    /// [`crate::pairing::Pairing`] alone and signs nothing a caller chooses.
    ///
    /// # Errors
    ///
    /// `NotAvailable` for a key this persona does not hold or may not pair with.
    pub fn pairing_signer(&self, key: PairSignerKey) -> Result<SessionPairSigner<'_>, PairError> {
        let usable = match key {
            PairSignerKey::Account { index } => !(index == 0 && self.reserves_account_zero()),
            PairSignerKey::Guardian(guardian) => self.guardian_secret(guardian).is_ok(),
        };
        if !usable {
            return Err(PairError::NotAvailable);
        }
        Ok(SessionPairSigner { session: self, key })
    }
}

/// Which of this persona's keys signs a pairing's statements.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PairSignerKey {
    Account { index: u32 },
    Guardian(GuardianKey),
}

pub struct SessionPairSigner<'a> {
    session: &'a Session,
    key: PairSignerKey,
}

impl SessionPairSigner<'_> {
    fn key(&self) -> Result<zeroize::Zeroizing<[u8; 32]>, PairError> {
        match self.key {
            PairSignerKey::Account { index } => self.session.signer_key(Signer::Derived { index }),
            PairSignerKey::Guardian(key) => self.session.guardian_secret(key),
        }
        .map_err(|_: KeyError| PairError::NotAvailable)
    }

    /// The address this signer pairs as.
    pub fn address(&self) -> Result<Address, PairError> {
        address_of(&*self.key()?).map_err(|_| PairError::NotAvailable)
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
