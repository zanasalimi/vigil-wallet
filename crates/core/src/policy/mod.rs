//! The signing policy: what a request means, how loudly to say so, and the digests that tie
//! a user's confirmation to exactly that. Pure functions of their inputs; keys, storage and
//! the clock belong to the caller.

pub(crate) mod chain;
pub(crate) mod chips;
mod digest;
mod evaluate;
pub(crate) mod format;
mod revert;
mod text;
mod types;
mod verdict;

pub use chips::{
    ChipKind, IntentChip, IntentOptions, intent_for_choice, intent_options, intent_options_with,
};
pub use digest::{confirm_digest, signing_digest};
pub use evaluate::{Inputs, MAX_RISK_SUBJECTS, evaluate};
pub use types::*;
pub use verdict::{
    Approval, CountedSimulation, Delta, Expected, Outcome, RiskExpected, RiskRole, RiskVerdict,
    count_risk, count_simulation,
};

use crate::signed_response::{TrustAnchor, effective_now};

/// What `Session::prepare` hands to the policy.
#[derive(Debug, Clone, Copy)]
pub struct PrepareInputs<'a> {
    pub request: &'a SignRequest,
    pub verdicts: &'a [Verdict],
    pub context: &'a SignContext,
    /// The signer's address, derived from the session's key.
    pub from: alloy_primitives::Address,
    pub anchor: &'a TrustAnchor,
    /// The system clock. The head in the context, when there is one, is held against it; see
    /// [`prepare`].
    pub now: u64,
}

/// Decodes the request, picks the verdict that counts, applies the policy and computes both
/// digests. `sign` calls this again with the same inputs and compares `confirm_digest`, so
/// anything that changed since the sheet was shown, an expired verdict included, needs a new
/// confirmation.
///
/// The system clock and the newest block time can each be wrong, so every check takes the
/// reading that is worse for the request. A response expires at the later of the two, so a
/// clock set back cannot revive one. A far expiry is measured from the earlier of the two,
/// so a clock set forward cannot make a long grant look short.
///
/// # Errors
///
/// `Refused` when the bytes cannot be read or the context is invalid.
pub fn prepare(inputs: &PrepareInputs<'_>) -> Result<Prepared, SignError> {
    let block_time = inputs.context.head.as_ref().map(|head| head.timestamp);
    let latest = effective_now(inputs.now, block_time);
    let earliest = block_time.map_or(inputs.now, |block| block.min(inputs.now));
    let digest = signing_digest(inputs.request);
    let expected = |chain_id| Expected {
        anchor: inputs.anchor,
        now: latest,
        chain_id,
        digest: &digest,
        from: inputs.from,
    };
    let simulation = match inputs.request {
        SignRequest::Transaction { chain_id, .. } => {
            count_simulation(inputs.verdicts, &expected(*chain_id))
        }
        // Messages, typed data and Safe transactions are never simulated, and the vault setup
        // is built by the core itself.
        SignRequest::PersonalMessage { .. }
        | SignRequest::TypedData { .. }
        | SignRequest::SafeTx { .. }
        | SignRequest::VaultCreate { .. } => None,
    };
    let risk_verdicts = count_risk(
        inputs.verdicts,
        &RiskExpected {
            anchor: inputs.anchor,
            now: latest,
            chain_id: inputs.request.chain_id(),
        },
    );
    let (summary, outcome) = evaluate(&Inputs {
        request: inputs.request,
        context: inputs.context,
        from: inputs.from,
        now: earliest,
        simulation: simulation.as_ref(),
        risk: simulation.as_ref().map_or(&[], |s| s.risk.as_slice()),
        risk_verdicts: &risk_verdicts,
    })?;
    let confirm_digest = confirm_digest(&digest, &summary, &outcome);
    Ok(Prepared {
        summary,
        outcome,
        digest,
        confirm_digest,
    })
}

impl Prepared {
    /// The gate in front of the signature. A blocked outcome never signs, and a confirmation
    /// signs only the exact sheet it was made for.
    ///
    /// # Errors
    ///
    /// `Refused` or `Blocked` for a blocked outcome, `ConfirmationInvalid` when `confirmed`
    /// is not this sheet's `confirm_digest`.
    pub fn authorise(&self, confirmed: &[u8]) -> Result<(), SignError> {
        if let PolicyOutcome::Blocked { reasons } = &self.outcome {
            let refused: Vec<ReasonCode> =
                reasons.iter().copied().filter(|r| r.is_refusal()).collect();
            return Err(if refused.is_empty() {
                SignError::Blocked {
                    reasons: reasons.clone(),
                }
            } else {
                SignError::Refused { reasons: refused }
            });
        }
        if same_bytes(confirmed, &self.confirm_digest) {
            Ok(())
        } else {
            Err(SignError::ConfirmationInvalid)
        }
    }
}

/// Compares without stopping at the first difference.
fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}
