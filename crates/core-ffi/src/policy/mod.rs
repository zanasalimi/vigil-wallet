//! The signing policy on the FFI boundary. The types follow `docs/api/contracts.md` and map
//! one to one onto `vigil_core::policy`; no rule is decided here. `summarize` is the advisory
//! preview for in-app screens and is part of the TypeScript surface. `Session::prepare` and
//! `Session::sign` on the native signer surface run the same code with the session's own
//! address.

mod approvals;
mod chips;
mod reason;
mod request;
mod summary;

use std::time::{SystemTime, UNIX_EPOCH};

use alloy_primitives::Address;
use vigil_core::policy as core;
use vigil_core::signed_response::TrustAnchor;

pub use approvals::{
    RevokeCall, RevokeTarget, contract_name, is_broad_grant, limit_approval, limit_approve_call,
    permit2_allowance_reads, permit2_invalidate_call, revoke_call,
};
pub use chips::{
    ChipKind, ChoiceResult, IntentChip, IntentOptions, intent_for_choice, intent_options,
};
#[cfg(feature = "signer")]
pub(crate) use chips::{choice_result, now};
pub use reason::ReasonCode;
pub use request::{
    AssetInfo, ChainHead, Intent, Permit2Read, Pretext, Requester, SignContext, SignRequest,
    VaultRef, VaultRole, Verdict,
};
pub(crate) use request::{parse_address, parse_amount};
pub use summary::{
    Amount, ApprovalChange, ApprovalStandard, Asset, DecodedCall, Delegation, DomainSummary,
    FromRow, Grant, IntentResult, OperatorGrant, OrderItem, OrderSummary, PolicyOutcome, Prepared,
    Severity, Simulation, SimulationStatus, Summary, SummaryKind, SummaryLine, TokenTransfer,
    TransactionSummary, TypedDataKind, TypedDataSummary, TypedField,
};

use crate::TRUST_ANCHOR;
use crate::guard::guarded;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum SignError {
    /// Never signable.
    #[error("the request cannot be signed")]
    Refused { reasons: Vec<ReasonCode> },
    /// Red, or an intent mismatch.
    #[error("the request is blocked")]
    Blocked { reasons: Vec<ReasonCode> },
    #[error("the confirmation does not match what is being signed")]
    ConfirmationInvalid,
    #[error("the session is locked")]
    Locked,
    #[error("internal error")]
    Internal,
}

impl From<core::SignError> for SignError {
    fn from(error: core::SignError) -> Self {
        match error {
            core::SignError::Refused { reasons } => Self::Refused {
                reasons: reasons.into_iter().map(Into::into).collect(),
            },
            core::SignError::Blocked { reasons } => Self::Blocked {
                reasons: reasons.into_iter().map(Into::into).collect(),
            },
            core::SignError::ConfirmationInvalid => Self::ConfirmationInvalid,
            core::SignError::Locked => Self::Locked,
            core::SignError::Internal => Self::Internal,
        }
    }
}

/// The request and context in the core's types, validated.
pub(crate) struct Inputs {
    pub request: core::SignRequest,
    pub verdicts: Vec<core::Verdict>,
    pub context: core::SignContext,
}

impl Inputs {
    pub(crate) fn parse(
        request: &SignRequest,
        verdicts: &[Verdict],
        context: &SignContext,
        signer: core::Signer,
    ) -> Result<Self, SignError> {
        Ok(Self {
            request: request.to_core(signer)?,
            verdicts: verdicts.iter().map(Into::into).collect(),
            context: context.try_into()?,
        })
    }

    /// Runs `call` with the trust anchor and the system clock; the core holds the clock
    /// against the head's block time in the context. Without
    /// an installed anchor no verdict can be verified, so none is passed on and the sheet
    /// reports the check as unavailable.
    pub(crate) fn with_environment<T>(
        &self,
        call: impl FnOnce(&[core::Verdict], &TrustAnchor, u64) -> Result<T, SignError>,
    ) -> Result<T, SignError> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| SignError::Internal)?
            .as_secs();
        let installed = TRUST_ANCHOR.read().map_err(|_| SignError::Internal)?;
        match installed.as_ref() {
            Some(anchor) => call(&self.verdicts, anchor, now),
            None => call(&[], &TrustAnchor::bundled(), now),
        }
    }

    pub(crate) fn prepare(&self, from: Address) -> Result<Prepared, SignError> {
        self.with_environment(|verdicts, anchor, now| {
            core::prepare(&core::PrepareInputs {
                request: &self.request,
                verdicts,
                context: &self.context,
                from,
                anchor,
                now,
            })
            .map(Into::into)
            .map_err(Into::into)
        })
    }
}

/// Advisory preview for in-app screens. Runs the same decoder and policy as the native
/// signer's `prepare`; `from` stands in for the address the unlocked wallet would derive, and
/// the sheet names no wallet, since the app holds no list to resolve `request.wallet` in.
///
/// Returns `Ok` with a blocked outcome whenever a summary can be built, refusals included, so
/// the sheet can show what was refused and why. `Err(Refused)` only when the bytes cannot be
/// decoded at all or an input is malformed.
#[uniffi::export]
pub fn summarize(
    request: SignRequest,
    verdicts: Vec<Verdict>,
    context: SignContext,
    from: String,
) -> Result<Prepared, SignError> {
    guarded(|| {
        let from = parse_address(&from)?;
        // Never signed: the signer only fills the sheet the preview builds.
        let preview = core::Signer::Derived { index: 0 };
        Inputs::parse(&request, &verdicts, &context, preview)?.prepare(from)
    })
}

/// How many addresses the app may ask the server about for one request. The core blocks a
/// request that names more, so the app reads the limit from here instead of keeping its own.
#[uniffi::export]
pub fn max_risk_subjects() -> u32 {
    u32::try_from(core::MAX_RISK_SUBJECTS).unwrap_or(u32::MAX)
}
