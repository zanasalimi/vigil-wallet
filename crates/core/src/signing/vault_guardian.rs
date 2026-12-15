//! The only ways a guardian key signs anything but pairing statements: the `cancel` call of a
//! guarded vault, a release the vault's owner asked for, and a sweep of the guardian account's
//! balance back to a wallet account.
//!
//! Every transaction here is built by the core from the pairing book's pin and the caller's fee
//! fields. A [`GuardianRequest`] cannot be made outside this module, so the policy layer can
//! sheet it and the gate can confirm it, but no caller can put its own bytes under a guardian
//! key. Typed data, personal messages, raw transactions and authorisations never reach one.

use alloy_primitives::{Address, U256, keccak256};
use subtle::ConstantTimeEq;

use super::{ConfirmGate, SignFailure, sign_digest, sign_transaction};
use crate::keys::{Confirmation, GuardianKey, GuardingBook, Hardware, KeyError, Session};
use crate::pairing::{Frame, PairError, PairedRecord, verify_release_request};
use crate::policy::{SignRequest, Signer, VaultRef};
use crate::signing::address_of;
use crate::vault::{AdminTicket, Eip1559, SafeTx, encode_eip1559, safe_tx_hash};

/// A vault by chain and Safe address.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultKey {
    pub chain_id: u64,
    pub safe: Address,
}

/// What the caller chooses about a guardian transaction: only its fees and nonce.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FeeInput {
    pub nonce: u64,
    pub max_fee_per_gas: U256,
    pub max_priority_fee_per_gas: U256,
    pub gas_limit: u64,
}

/// The raw results of the Delay's `txNonce()` and `queueNonce()` calls, one 32-byte word each.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DelayReads {
    pub tx_nonce: Vec<u8>,
    pub queue_nonce: Vec<u8>,
}

/// A vault this persona guards, as the pairing book holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GuardedVault {
    pub vault: VaultRef,
    pub key: GuardianKey,
    /// `false` once the pin was replaced or forgotten: only a sweep is still possible.
    pub active: bool,
    /// The pairing that holds this vault's pin; releases are checked against its peer key.
    pub pairing: PairedRecord,
}

/// What the guardian entry points ask of the pairing book.
pub trait GuardedVaults: GuardingBook {
    /// The pin for `vault` if this persona holds it in the guardian role.
    fn guarded(&self, vault: VaultKey) -> Option<GuardedVault>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum GuardianError {
    /// This persona does not guard that vault, or no longer does.
    #[error("this phone does not guard that vault")]
    NotPaired,
    /// The new Delay nonce is not after the current one and at most the queue's.
    #[error("there is nothing waiting to stop up to that number")]
    NonceOutOfRange,
    /// A Delay read is not one 32-byte word.
    #[error("the vault reads are malformed")]
    BadReads,
    /// The balance does not cover the fee.
    #[error("the balance does not cover the fee")]
    BalanceTooLow,
    /// The release names another transaction or vault than the verified request.
    #[error("this is not the release that was asked for")]
    Mismatch,
    #[error("the release request cannot be used")]
    Pair(PairError),
    #[error("the key is unavailable")]
    Key(KeyError),
}

/// A Safe transaction hash the owner of a guarded vault asked this phone to co-sign, checked
/// against the peer key of the pairing that holds the vault's pin.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReleaseTicket {
    vault: VaultKey,
    safe_tx_hash: [u8; 32],
    transcript: [u8; 32],
}

impl ReleaseTicket {
    pub fn vault(&self) -> VaultKey {
        self.vault
    }

    pub fn safe_tx_hash(&self) -> [u8; 32] {
        self.safe_tx_hash
    }
}

/// Checks a release request frame against the vault's pin in `book`.
///
/// # Errors
///
/// `NotPaired` for a vault this persona does not actively guard; otherwise the request check's
/// own error.
pub fn release_ticket(
    book: &dyn GuardedVaults,
    frame: &Frame,
    now: u64,
) -> Result<ReleaseTicket, GuardianError> {
    let Frame::SafeTxRequest { tx, .. } = frame else {
        return Err(GuardianError::Pair(PairError::BadFrame));
    };
    let vault = VaultKey {
        chain_id: tx.chain_id,
        safe: tx.safe,
    };
    let pin = active_pin(book, vault)?;
    let request = verify_release_request(&pin.pairing, frame, &[pin.vault], now)
        .map_err(GuardianError::Pair)?;
    Ok(ReleaseTicket {
        vault,
        safe_tx_hash: request.safe_tx_hash,
        transcript: pin.pairing.transcript,
    })
}

fn active_pin(book: &dyn GuardedVaults, vault: VaultKey) -> Result<GuardedVault, GuardianError> {
    book.guarded(vault)
        .filter(|pin| {
            pin.active && pin.vault.chain_id == vault.chain_id && pin.vault.safe == vault.safe
        })
        .ok_or(GuardianError::NotPaired)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Purpose {
    Cancel,
    Release,
    Sweep,
}

/// A request only the builders below make. Prepare its sheet with [`Self::sign_request`] from
/// [`Self::from`], then sign it with [`Session::guardian_sign`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GuardianRequest {
    vault: VaultKey,
    key: GuardianKey,
    from: Address,
    purpose: Purpose,
    request: SignRequest,
}

impl GuardianRequest {
    /// The request for the policy layer. Its `signer` names no key: the guardian key is found
    /// again from the pin at signing time.
    pub fn sign_request(&self) -> &SignRequest {
        &self.request
    }

    /// The guardian address that signs.
    pub fn from(&self) -> Address {
        self.from
    }

    /// The pin's vault, the only one the policy layer should know about for this sheet.
    pub fn vault(&self) -> VaultKey {
        self.vault
    }
}

/// The policy layer has no guardian signer; the field is never used to find a key.
const NO_WALLET_SIGNER: Signer = Signer::Derived { index: 0 };

fn word(bytes: &[u8]) -> Result<U256, GuardianError> {
    let word: [u8; 32] = bytes.try_into().map_err(|_| GuardianError::BadReads)?;
    Ok(U256::from_be_bytes(word))
}

impl Session {
    fn guardian_from(&self, key: GuardianKey) -> Result<Address, GuardianError> {
        let secret = self.guardian_secret(key).map_err(GuardianError::Key)?;
        address_of(&secret).map_err(GuardianError::Key)
    }

    /// `cancel(new_tx_nonce)` to the vault's canceller from its guardian address. Refused
    /// unless `txNonce < new_tx_nonce <= queueNonce`, so it stops at least one waiting
    /// withdrawal and names none that was never queued.
    ///
    /// # Errors
    ///
    /// See [`GuardianError`].
    pub fn guardian_cancel(
        &self,
        book: &dyn GuardedVaults,
        vault: VaultKey,
        new_tx_nonce: U256,
        reads: &DelayReads,
        fee: FeeInput,
    ) -> Result<GuardianRequest, GuardianError> {
        let pin = active_pin(book, vault)?;
        let (tx_nonce, queue_nonce) = (word(&reads.tx_nonce)?, word(&reads.queue_nonce)?);
        if !(tx_nonce < new_tx_nonce && new_tx_nonce <= queue_nonce) {
            return Err(GuardianError::NonceOutOfRange);
        }
        let mut data = keccak256("cancel(uint256)")
            .get(..4)
            .unwrap_or_default()
            .to_vec();
        data.extend_from_slice(&new_tx_nonce.to_be_bytes::<32>());
        let tx = encode_eip1559(&Eip1559 {
            chain_id: vault.chain_id,
            nonce: fee.nonce,
            max_priority_fee_per_gas: fee.max_priority_fee_per_gas,
            max_fee_per_gas: fee.max_fee_per_gas,
            gas_limit: fee.gas_limit,
            to: pin.vault.canceller,
            value: U256::ZERO,
            data: &data,
        });
        self.guardian_request(
            &pin,
            Purpose::Cancel,
            SignRequest::Transaction {
                signer: NO_WALLET_SIGNER,
                chain_id: vault.chain_id,
                tx,
            },
        )
    }

    /// The co-signature the vault's owner asked for in `ticket`. `tx` must hash to the ticket's
    /// hash; `admin` is the ticket for a guardian replacement, as the owner's sheet takes it.
    ///
    /// # Errors
    ///
    /// See [`GuardianError`].
    pub fn guardian_release(
        &self,
        book: &dyn GuardedVaults,
        ticket: &ReleaseTicket,
        tx: &SafeTx,
        admin: Option<AdminTicket>,
    ) -> Result<GuardianRequest, GuardianError> {
        let pin = active_pin(book, ticket.vault)?;
        let same_pairing = bool::from(pin.pairing.transcript.ct_eq(&ticket.transcript));
        let same_tx = bool::from(safe_tx_hash(tx).0.ct_eq(&ticket.safe_tx_hash));
        if !(same_pairing && same_tx) {
            return Err(GuardianError::Mismatch);
        }
        self.guardian_request(
            &pin,
            Purpose::Release,
            SignRequest::SafeTx {
                signer: NO_WALLET_SIGNER,
                tx: tx.clone(),
                ticket: admin,
            },
        )
    }

    /// The whole `balance` of the vault's guardian address less the most the fee can cost, to
    /// wallet account `to_account` of this persona. Allowed for a pin that is no longer active,
    /// so a guardian that stopped guarding still gets its gas back.
    ///
    /// # Errors
    ///
    /// See [`GuardianError`]; `Key(NotAvailable)` for the reserved account 0.
    pub fn guardian_sweep(
        &self,
        book: &dyn GuardedVaults,
        vault: VaultKey,
        to_account: u32,
        balance: U256,
        fee: FeeInput,
    ) -> Result<GuardianRequest, GuardianError> {
        let pin = book
            .guarded(vault)
            .filter(|pin| pin.vault.chain_id == vault.chain_id && pin.vault.safe == vault.safe)
            .ok_or(GuardianError::NotPaired)?;
        if to_account == 0 && self.reserves_account_zero() {
            return Err(GuardianError::Key(KeyError::NotAvailable));
        }
        let to = self
            .signer_address(Signer::Derived { index: to_account })
            .map_err(GuardianError::Key)?;
        let most_fee = U256::from(fee.gas_limit)
            .checked_mul(fee.max_fee_per_gas)
            .ok_or(GuardianError::BalanceTooLow)?;
        let value = balance
            .checked_sub(most_fee)
            .filter(|value| !value.is_zero())
            .ok_or(GuardianError::BalanceTooLow)?;
        let tx = encode_eip1559(&Eip1559 {
            chain_id: vault.chain_id,
            nonce: fee.nonce,
            max_priority_fee_per_gas: fee.max_priority_fee_per_gas,
            max_fee_per_gas: fee.max_fee_per_gas,
            gas_limit: fee.gas_limit,
            to,
            value,
            data: &[],
        });
        self.guardian_request(
            &pin,
            Purpose::Sweep,
            SignRequest::Transaction {
                signer: NO_WALLET_SIGNER,
                chain_id: vault.chain_id,
                tx,
            },
        )
    }

    fn guardian_request(
        &self,
        pin: &GuardedVault,
        purpose: Purpose,
        request: SignRequest,
    ) -> Result<GuardianRequest, GuardianError> {
        let from = self.guardian_from(pin.key)?;
        // A pin whose guardian is not this key is not one this persona can act for.
        if from != pin.vault.guardian {
            return Err(GuardianError::NotPaired);
        }
        Ok(GuardianRequest {
            vault: VaultKey {
                chain_id: pin.vault.chain_id,
                safe: pin.vault.safe,
            },
            key: pin.key,
            from,
            purpose,
            request,
        })
    }

    /// Signs `request` with its guardian key once the pin still allows it, `gate` rebuilds a
    /// confirmation digest equal to `confirmed` and `confirmation` verifies. Returns the signed
    /// transaction, or the 65-byte signature over the Safe transaction hash for a release.
    ///
    /// # Errors
    ///
    /// `NotPaired` when the pin is gone, inactive for a cancel or release, or names another
    /// key; otherwise as [`Session::sign`].
    pub fn guardian_sign<G: ConfirmGate>(
        &self,
        book: &dyn GuardedVaults,
        request: &GuardianRequest,
        gate: &G,
        confirmed: &[u8],
        confirmation: &Confirmation,
        hardware: &dyn Hardware,
    ) -> Result<Vec<u8>, SignFailure<G::Denied>> {
        let pin = book
            .guarded(request.vault)
            .filter(|pin| {
                pin.key == request.key && (pin.active || request.purpose == Purpose::Sweep)
            })
            .ok_or(SignFailure::NotPaired)?;
        let key = self.guardian_secret(pin.key).map_err(SignFailure::Key)?;
        let address = address_of(&key).map_err(SignFailure::Key)?;
        if address != request.from || address != pin.vault.guardian {
            return Err(SignFailure::NotPaired);
        }
        let rebuilt = gate
            .confirm_digest(&request.request, address)
            .map_err(SignFailure::Denied)?;
        if !bool::from(rebuilt.as_slice().ct_eq(confirmed)) {
            return Err(SignFailure::ConfirmationInvalid);
        }
        if gate.requires_password(&request.request, address)
            && !matches!(confirmation, Confirmation::Password { .. })
        {
            return Err(SignFailure::ConfirmationInvalid);
        }
        if !self.confirmation_valid(&rebuilt, confirmation, hardware) {
            return Err(SignFailure::ConfirmationInvalid);
        }
        match &request.request {
            SignRequest::Transaction { chain_id, tx, .. } => {
                sign_transaction(&key, *chain_id, tx).map_err(SignFailure::Signature)
            }
            SignRequest::SafeTx { tx, .. } => sign_digest(&key, &safe_tx_hash(tx).0)
                .map(|signature| signature.to_vec())
                .map_err(SignFailure::Signature),
            // The builders above make nothing else.
            _ => Err(SignFailure::NotPaired),
        }
    }
}
