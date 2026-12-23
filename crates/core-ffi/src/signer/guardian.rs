//! The guardian entry points on the native surface: cancel a queued withdrawal, co-sign a
//! release the owner asked for, and sweep the guardian address back to a wallet account. The
//! core builds every transaction from the pin in this persona's pairing book and the caller's
//! fee fields; the key is the one the book recorded for that pairing, never one the caller names.

use std::sync::Arc;

use alloy_primitives::U256;
use vigil_core::pairing::PairingBook;
use vigil_core::signing::{self as core, GuardedVaults, PolicyGate};
use vigil_core::vault::AdminTicket as CoreAdminTicket;

use super::book::{DelayReads, ReleaseTicket, VaultKey};
use super::hardware::{HardwareBinding, Native};
use super::pairing::PairError;
use super::session::{Confirmation, GatedSignError, Session, sign_error};
use crate::guard::{Internal, guarded};
use crate::policy::{Inputs, Prepared, ReasonCode, SignContext, SignError, Verdict, parse_amount};
use crate::vault::AdminTicket;

/// The fee fields of a guardian transaction; amounts in wei as decimal strings.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FeeInput {
    /// The guardian address's pending nonce, read from the chain.
    pub nonce: u64,
    pub max_fee_per_gas: String,
    pub max_priority_fee_per_gas: String,
    pub gas_limit: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum GuardianError {
    #[error("this phone does not guard that vault")]
    NotPaired,
    #[error("there is nothing waiting to stop up to that number")]
    NonceOutOfRange,
    #[error("the input is malformed")]
    BadInput,
    #[error("the balance does not cover the fee")]
    BalanceTooLow,
    #[error("this is not the release that was asked for")]
    Mismatch,
    #[error("the release request cannot be used")]
    Request { error: PairError },
    #[error("the session is locked")]
    Locked,
    #[error("internal error")]
    Internal,
}

impl Internal for GuardianError {
    fn internal() -> Self {
        Self::Internal
    }
}

impl From<core::GuardianError> for GuardianError {
    fn from(error: core::GuardianError) -> Self {
        use vigil_core::keys::KeyError;
        match error {
            core::GuardianError::NotPaired => Self::NotPaired,
            core::GuardianError::NonceOutOfRange => Self::NonceOutOfRange,
            core::GuardianError::BadReads => Self::BadInput,
            core::GuardianError::BalanceTooLow => Self::BalanceTooLow,
            core::GuardianError::Mismatch => Self::Mismatch,
            core::GuardianError::Pair(error) => Self::Request {
                error: error.into(),
            },
            core::GuardianError::Key(KeyError::NotAvailable | KeyError::IndexOutOfRange) => {
                Self::BadInput
            }
            core::GuardianError::Key(_) => Self::Internal,
        }
    }
}

/// A guardian transaction the core built. Prepare its sheet with
/// [`Session::guardian_prepare`] and sign it with [`Session::guardian_sign`].
#[derive(Debug, uniffi::Object)]
pub struct GuardianRequest {
    inner: core::GuardianRequest,
    vault: vigil_core::policy::VaultRef,
}

fn book_of(book: &[u8]) -> Result<PairingBook, GuardianError> {
    PairingBook::decode(book).map_err(|_| GuardianError::BadInput)
}

fn vault_key(vault: &VaultKey) -> Result<vigil_core::pairing::VaultKey, GuardianError> {
    vault.try_into().map_err(|_| GuardianError::BadInput)
}

fn amount(text: &str) -> Result<U256, GuardianError> {
    parse_amount(text).map_err(|_| GuardianError::BadInput)
}

fn fee(fee: &FeeInput) -> Result<core::FeeInput, GuardianError> {
    Ok(core::FeeInput {
        nonce: fee.nonce,
        max_fee_per_gas: amount(&fee.max_fee_per_gas)?,
        max_priority_fee_per_gas: amount(&fee.max_priority_fee_per_gas)?,
        gas_limit: fee.gas_limit,
    })
}

impl GuardianRequest {
    /// The policy inputs for this request: only its own vault is known, and the wallet itself
    /// is the requester, whatever the caller's context says. A transaction's intent is the one
    /// the core derives from its bytes: the core built it from the guardian's own action on its
    /// pin, so there is no outside request to question and the sheet asks nothing it cannot
    /// answer. A release co-signs a Safe transaction, which has no derived intent.
    fn inputs(&self, verdicts: &[Verdict], context: &SignContext) -> Result<Inputs, SignError> {
        let mut context = vigil_core::policy::SignContext::try_from(context)?;
        let request = self.inner.sign_request().clone();
        context.vaults = vec![self.vault];
        context.requester = vigil_core::policy::Requester::Wallet;
        context.intent = matches!(request, vigil_core::policy::SignRequest::Transaction { .. })
            .then_some(vigil_core::policy::Intent::Derived);
        Ok(Inputs {
            request,
            verdicts: verdicts.iter().map(Into::into).collect(),
            context,
        })
    }
}

impl Session {
    fn guardian_request(
        &self,
        book: &[u8],
        build: impl FnOnce(
            &vigil_core::keys::Session,
            &PairingBook,
        ) -> Result<core::GuardianRequest, core::GuardianError>,
    ) -> Result<Arc<GuardianRequest>, GuardianError> {
        guarded(|| {
            let book = book_of(book)?;
            let inner =
                self.with_open(GuardianError::Locked, GuardianError::Internal, |session| {
                    build(session, &book).map_err(GuardianError::from)
                })?;
            let vault = book
                .guarded_vault(inner.vault())
                .ok_or(GuardianError::NotPaired)?
                .vault;
            Ok(Arc::new(GuardianRequest { inner, vault }))
        })
    }
}

#[uniffi::export]
impl Session {
    /// `cancel(new_tx_nonce)` to the vault's canceller, from its guardian address. Refused
    /// with `NonceOutOfRange` unless the Delay's `txNonce < new_tx_nonce <= queueNonce`, read
    /// with `book_delay_nonce_reads`.
    pub fn guardian_cancel(
        &self,
        book: Vec<u8>,
        vault: VaultKey,
        new_tx_nonce: String,
        reads: DelayReads,
        fee_input: FeeInput,
    ) -> Result<Arc<GuardianRequest>, GuardianError> {
        let vault = vault_key(&vault)?;
        let new_tx_nonce = amount(&new_tx_nonce)?;
        let fee_input = fee(&fee_input)?;
        let reads = vigil_core::pairing::DelayReads {
            tx_nonce: reads.tx_nonce,
            queue_nonce: reads.queue_nonce,
        };
        self.guardian_request(&book, |session, book| {
            session.guardian_cancel(book, vault, new_tx_nonce, &reads, fee_input)
        })
    }

    /// The co-signature for the release `ticket` that `pair_verify_release_request` issued.
    /// `admin` is the ticket of a guardian replacement, as the owner's sheet takes it.
    pub fn guardian_release(
        &self,
        book: Vec<u8>,
        ticket: Arc<ReleaseTicket>,
        admin: Option<Arc<AdminTicket>>,
    ) -> Result<Arc<GuardianRequest>, GuardianError> {
        let admin: Option<CoreAdminTicket> = admin.map(|ticket| ticket.inner.clone());
        self.guardian_request(&book, |session, book| {
            session.guardian_release(book, ticket.inner(), admin)
        })
    }

    /// The guardian address's whole `balance` less the most the fee can cost, to the derived
    /// wallet `to_wallet` of the stored list `wallets`; any other entry is `BadInput`. Works
    /// for a vault this persona no longer guards.
    #[allow(
        clippy::too_many_arguments,
        reason = "the sweep plus the list that names its target"
    )]
    pub fn guardian_sweep(
        &self,
        book: Vec<u8>,
        vault: VaultKey,
        wallets: Vec<u8>,
        to_wallet: u32,
        balance: String,
        fee_input: FeeInput,
    ) -> Result<Arc<GuardianRequest>, GuardianError> {
        let to_account =
            super::wallets::derived_index(&wallets, to_wallet).ok_or(GuardianError::BadInput)?;
        let vault = vault_key(&vault)?;
        let balance = amount(&balance)?;
        let fee_input = fee(&fee_input)?;
        self.guardian_request(&book, |session, book| {
            session.guardian_sweep(book, vault, to_account, balance, fee_input)
        })
    }

    /// The sheet for a guardian request, as `prepare` builds one for a wallet request.
    pub fn guardian_prepare(
        &self,
        request: Arc<GuardianRequest>,
        verdicts: Vec<Verdict>,
        context: SignContext,
    ) -> Result<Prepared, SignError> {
        guarded(|| {
            request
                .inputs(&verdicts, &context)?
                .prepare(request.inner.from())
        })
    }

    /// Signs a guardian request once `book` still holds its pin with the same key and the
    /// rebuilt sheet's digest equals `confirmed`. Returns the signed transaction, or the
    /// 65-byte signature over the Safe transaction hash for a release.
    #[allow(clippy::too_many_arguments, reason = "mirrors `sign` plus the book")]
    pub fn guardian_sign(
        &self,
        book: Vec<u8>,
        request: Arc<GuardianRequest>,
        verdicts: Vec<Verdict>,
        context: SignContext,
        confirmed: Vec<u8>,
        confirmation: Confirmation,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, SignError> {
        guarded(|| {
            let book = PairingBook::decode(&book).map_err(|_| SignError::Refused {
                reasons: vec![ReasonCode::MalformedInput],
            })?;
            let inputs = request.inputs(&verdicts, &context)?;
            let confirmation = vigil_core::keys::Confirmation::from(confirmation);
            inputs.with_environment(|verdicts, anchor, now| {
                let gate = PolicyGate {
                    verdicts,
                    context: &inputs.context,
                    anchor,
                    now,
                    confirmed: &confirmed,
                };
                self.with_open(
                    GatedSignError::Locked,
                    GatedSignError::Internal,
                    |session| {
                        session
                            .guardian_sign(
                                &book,
                                &request.inner,
                                &gate,
                                &confirmed,
                                &confirmation,
                                &Native(hardware),
                            )
                            .map_err(GatedSignError::Failed)
                    },
                )
                .map_err(sign_error)
            })
        })
    }
}
