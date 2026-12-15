//! The guardian entry points on the native surface: cancel a queued withdrawal, co-sign a
//! release the owner asked for, and sweep the guardian address back to a wallet account. The
//! core builds every transaction from the vault's pin and the caller's fee fields; the native
//! module passes the pins it holds for this persona, read from its sealed pairing records.

use std::sync::Arc;

use alloy_primitives::U256;
use vigil_core::signing::{self as core, PolicyGate};
use vigil_core::vault::AdminTicket as CoreAdminTicket;

use super::hardware::{HardwareBinding, Native};
use super::pairing::{PairError, PairedRecord};
use super::session::{Confirmation, GatedSignError, GuardianKey, Session, sign_error};
use crate::frame::Frame;
use crate::guard::{Internal, guarded};
use crate::policy::{Inputs, Prepared, SignContext, SignError, VaultRef, Verdict, parse_amount};
use crate::vault::{AdminTicket, SafeTx};

/// A vault this persona guards, as its pairing record holds it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GuardedVault {
    pub vault: VaultRef,
    pub key: GuardianKey,
    /// `false` once the pin was replaced or forgotten: only a sweep is still possible.
    pub active: bool,
    pub pairing: PairedRecord,
}

/// The fee fields of a guardian transaction; amounts in wei as decimal strings.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FeeInput {
    /// The guardian address's pending nonce, read from the chain.
    pub nonce: u64,
    pub max_fee_per_gas: String,
    pub max_priority_fee_per_gas: String,
    pub gas_limit: u64,
}

/// The raw 32-byte results of the Delay's `txNonce()` and `queueNonce()` calls.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DelayReads {
    pub tx_nonce: Vec<u8>,
    pub queue_nonce: Vec<u8>,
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

/// The pins the caller holds, as the pairing book the core asks.
struct Pins(Vec<core::GuardedVault>);

impl vigil_core::keys::GuardingBook for Pins {
    fn guarding_active(&self) -> bool {
        self.0.iter().any(|pin| pin.active)
    }
}

impl core::GuardedVaults for Pins {
    fn guarded(&self, vault: core::VaultKey) -> Option<core::GuardedVault> {
        self.0
            .iter()
            .find(|pin| pin.vault.chain_id == vault.chain_id && pin.vault.safe == vault.safe)
            .cloned()
    }
}

fn pin(pin: &GuardedVault) -> Result<core::GuardedVault, GuardianError> {
    Ok(core::GuardedVault {
        vault: (&pin.vault)
            .try_into()
            .map_err(|_| GuardianError::BadInput)?,
        key: pin.key.into(),
        active: pin.active,
        pairing: pin
            .pairing
            .clone()
            .try_into()
            .map_err(|_| GuardianError::BadInput)?,
    })
}

fn vault_key(pin: &core::GuardedVault) -> core::VaultKey {
    core::VaultKey {
        chain_id: pin.vault.chain_id,
        safe: pin.vault.safe,
    }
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

fn now() -> Result<u64, GuardianError> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .map_err(|_| GuardianError::Internal)
}

impl GuardianRequest {
    /// The policy inputs for this request: only its own vault is known, and the wallet itself
    /// is the requester, whatever the caller's context says.
    fn inputs(&self, verdicts: &[Verdict], context: &SignContext) -> Result<Inputs, SignError> {
        let mut context = vigil_core::policy::SignContext::try_from(context)?;
        context.vaults = vec![self.vault];
        context.requester = vigil_core::policy::Requester::Wallet;
        Ok(Inputs {
            request: self.inner.sign_request().clone(),
            verdicts: verdicts.iter().map(Into::into).collect(),
            context,
        })
    }
}

impl Session {
    fn guardian_request(
        &self,
        guarded_vault: &GuardedVault,
        build: impl FnOnce(
            &vigil_core::keys::Session,
            &Pins,
            core::VaultKey,
        ) -> Result<core::GuardianRequest, core::GuardianError>,
    ) -> Result<Arc<GuardianRequest>, GuardianError> {
        guarded(|| {
            let pin = pin(guarded_vault)?;
            let (key, vault) = (vault_key(&pin), pin.vault);
            let pins = Pins(vec![pin]);
            self.with_open(GuardianError::Locked, GuardianError::Internal, |session| {
                build(session, &pins, key).map_err(GuardianError::from)
            })
            .map(|inner| Arc::new(GuardianRequest { inner, vault }))
        })
    }
}

#[uniffi::export]
impl Session {
    /// `cancel(new_tx_nonce)` to the vault's canceller, from its guardian address. Refused
    /// with `NonceOutOfRange` unless the Delay's `txNonce < new_tx_nonce <= queueNonce`.
    pub fn guardian_cancel(
        &self,
        pin: GuardedVault,
        new_tx_nonce: String,
        reads: DelayReads,
        fee_input: FeeInput,
    ) -> Result<Arc<GuardianRequest>, GuardianError> {
        let new_tx_nonce = amount(&new_tx_nonce)?;
        let fee_input = fee(&fee_input)?;
        let reads = core::DelayReads {
            tx_nonce: reads.tx_nonce,
            queue_nonce: reads.queue_nonce,
        };
        self.guardian_request(&pin, |session, pins, vault| {
            session.guardian_cancel(pins, vault, new_tx_nonce, &reads, fee_input)
        })
    }

    /// The co-signature for the release request in `frame`, checked against the pin's pairing
    /// and the phone's clock; `tx` must be exactly the transaction it names. `admin` is the
    /// ticket of a guardian replacement, as the owner's sheet takes it.
    pub fn guardian_release(
        &self,
        pin: GuardedVault,
        frame: Frame,
        tx: SafeTx,
        admin: Option<Arc<AdminTicket>>,
    ) -> Result<Arc<GuardianRequest>, GuardianError> {
        let frame =
            vigil_core::pairing::Frame::try_from(&frame).map_err(|_| GuardianError::Request {
                error: PairError::BadFrame,
            })?;
        let tx = vigil_core::vault::SafeTx::try_from(&tx).map_err(|_| GuardianError::BadInput)?;
        let admin: Option<CoreAdminTicket> = admin.map(|ticket| ticket.inner.clone());
        let now = now()?;
        self.guardian_request(&pin, |session, pins, _| {
            let ticket = core::release_ticket(pins, &frame, now)?;
            session.guardian_release(pins, &ticket, &tx, admin)
        })
    }

    /// The guardian address's whole `balance` less the most the fee can cost, to wallet account
    /// `to_account`. Works for a pin that is no longer active.
    pub fn guardian_sweep(
        &self,
        pin: GuardedVault,
        to_account: u32,
        balance: String,
        fee_input: FeeInput,
    ) -> Result<Arc<GuardianRequest>, GuardianError> {
        let balance = amount(&balance)?;
        let fee_input = fee(&fee_input)?;
        self.guardian_request(&pin, |session, pins, vault| {
            session.guardian_sweep(pins, vault, to_account, balance, fee_input)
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

    /// Signs a guardian request once `pin` still allows it and the rebuilt sheet's digest
    /// equals `confirmed`. Returns the signed transaction, or the 65-byte signature over the
    /// Safe transaction hash for a release.
    #[allow(clippy::too_many_arguments, reason = "mirrors `sign` plus the pin")]
    pub fn guardian_sign(
        &self,
        pin: GuardedVault,
        request: Arc<GuardianRequest>,
        verdicts: Vec<Verdict>,
        context: SignContext,
        confirmed: Vec<u8>,
        confirmation: Confirmation,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, SignError> {
        guarded(|| {
            let pins = Pins(vec![self::pin(&pin).map_err(|_| SignError::Refused {
                reasons: vec![crate::policy::ReasonCode::MalformedInput],
            })?]);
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
                                &pins,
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
