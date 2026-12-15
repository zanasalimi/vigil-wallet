//! Signing: the secp256k1 signatures themselves and the gate that releases
//! a signature only for the exact sheet the user confirmed.
//!
//! The sheet comes from the policy layer. It reaches `sign` through [`ConfirmGate`]: given the
//! request and the signer's address, the gate rebuilds the confirmation digest from scratch,
//! or refuses.

mod eth;
mod gate;
mod guardian;
mod vault_guardian;

pub use eth::{SignatureError, address_of, sign_digest, sign_personal_message, sign_transaction};
pub use gate::PolicyGate;
pub use guardian::{PairSignerKey, SessionPairSigner};
pub use vault_guardian::{
    DelayReads, FeeInput, GuardedVault, GuardedVaults, GuardianError, GuardianRequest,
    ReleaseTicket, VaultKey, release_ticket,
};

use alloy_primitives::Address;
use p256::ecdsa::{
    Signature as PresenceSignature, VerifyingKey as PresenceKey, signature::Verifier,
};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use crate::decode::{DecodeContext, typed_data_digest};
use crate::keys::{Confirmation, Hardware, KeyError, Session};
use crate::policy::{SignRequest, Signer, VaultRef};
use crate::vault::{safe_tx_hash, setup_safe_tx, setup_transaction, vault_plan};

/// Rebuilds the confirmation digest for a request, as the policy layer sees it now. Refusals
/// and blocked outcomes come back as `Denied` and stop signing.
pub trait ConfirmGate {
    type Denied;

    fn confirm_digest(
        &self,
        request: &SignRequest,
        signer: Address,
    ) -> Result<[u8; 32], Self::Denied>;

    /// The vaults this persona is paired for, which decide what the generic path must not
    /// sign. Empty unless the gate knows better.
    fn vaults(&self) -> &[VaultRef] {
        &[]
    }

    /// Whether the request may only be confirmed with the password, never with presence alone.
    fn requires_password(&self, _request: &SignRequest, _signer: Address) -> bool {
        false
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum SignFailure<D> {
    /// The gate refused or blocked the request.
    Denied(D),
    /// A call to a paired vault's canceller, which only its guardian sends, through its own
    /// entry point. Refused before the gate runs.
    NotPaired,
    /// Account 0 of a slot that keeps it as the legacy guardian key.
    AccountReserved,
    /// A Safe transaction for a paired vault that the signing account does not own.
    NotVaultOwner,
    /// The rebuilt confirmation digest differs from the confirmed one, or the confirmation
    /// does not verify. A wrong password lands here too.
    ConfirmationInvalid,
    Key(KeyError),
    Signature(SignatureError),
    /// The typed data cannot be hashed. The gate has already passed it, so this only happens
    /// when the two disagree, and then nothing is signed.
    TypedDataUnreadable,
    /// The vault plan cannot be rebuilt. The gate has already passed it, so this only happens
    /// when the two disagree, and then nothing is signed.
    VaultUnreadable,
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

    /// The address `signer` signs from. The sheet names it and verdicts bind to it.
    pub fn signer_address(&self, signer: Signer) -> Result<Address, KeyError> {
        address_of(&*self.signer_key(signer)?)
    }

    fn confirmation_valid(
        &self,
        confirm_digest: &[u8; 32],
        confirmation: &Confirmation,
        hardware: &dyn Hardware,
    ) -> bool {
        match confirmation {
            Confirmation::Password { password } => self.check_password(password, hardware).is_ok(),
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
        request: &SignRequest,
        gate: &G,
        confirmed: &[u8],
        confirmation: &Confirmation,
        hardware: &dyn Hardware,
    ) -> Result<Vec<u8>, SignFailure<G::Denied>> {
        self.may_use(request.signer())?;
        let key = self
            .signer_key(request.signer())
            .map_err(SignFailure::Key)?;
        let address = address_of(&key).map_err(SignFailure::Key)?;
        self.may_sign(request, gate.vaults(), address)?;
        let rebuilt = gate
            .confirm_digest(request, address)
            .map_err(SignFailure::Denied)?;
        if !bool::from(rebuilt.as_slice().ct_eq(confirmed)) {
            return Err(SignFailure::ConfirmationInvalid);
        }
        if gate.requires_password(request, address)
            && !matches!(confirmation, Confirmation::Password { .. })
        {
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
            SignRequest::SafeTx { tx, .. } => sign_digest(&key, &safe_tx_hash(tx).0)
                .map(|signature| signature.to_vec())
                .map_err(SignFailure::Signature),
            SignRequest::VaultCreate {
                params,
                nonce,
                max_fee_per_gas,
                max_priority_fee_per_gas,
                ..
            } => {
                let plan = vault_plan(params).map_err(|_| SignFailure::VaultUnreadable)?;
                // The owner signs the Safe's first transaction in advance, so the one
                // transaction that creates the vault also configures it.
                let owner_signature = sign_digest(&key, &safe_tx_hash(&setup_safe_tx(&plan)).0)
                    .map_err(SignFailure::Signature)?;
                let unsigned = setup_transaction(
                    &plan,
                    &params.salt,
                    &owner_signature,
                    *nonce,
                    *max_fee_per_gas,
                    *max_priority_fee_per_gas,
                )
                .map_err(|_| SignFailure::VaultUnreadable)?;
                sign_transaction(&key, params.chain_id, &unsigned).map_err(SignFailure::Signature)
            }
            SignRequest::TypedData { chain_id, json, .. } => {
                let context = DecodeContext::new(*chain_id, 0, address);
                let digest = typed_data_digest(&context, json)
                    .map_err(|_| SignFailure::TypedDataUnreadable)?;
                sign_digest(&key, &digest)
                    .map(|signature| signature.to_vec())
                    .map_err(SignFailure::Signature)
            }
        }
    }
}
