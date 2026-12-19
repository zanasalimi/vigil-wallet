//! The options the signing sheet offers for "What were you trying to do?". The core writes
//! every label from the request's own bytes and rebuilds the picked option from them again at
//! `prepare` and `sign`, so a pick cannot be swapped for another between the comparison and
//! the signature: the confirmation digest covers it.

use std::time::{SystemTime, UNIX_EPOCH};

use vigil_core::policy as core;

use super::request::{Intent, SignContext, SignRequest, Verdict};
use super::summary::{IntentResult, PolicyOutcome, Prepared};
use super::{Inputs, SignError, parse_address};
use crate::guard::guarded;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ChipKind {
    /// What the request does, in the core's words.
    Derived,
    /// A different kind of request than this one.
    Decoy,
    NotSure,
}

impl From<core::ChipKind> for ChipKind {
    fn from(kind: core::ChipKind) -> Self {
        match kind {
            core::ChipKind::Derived => Self::Derived,
            core::ChipKind::Decoy => Self::Decoy,
            core::ChipKind::NotSure => Self::NotSure,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct IntentChip {
    /// Opaque; hand it back to `intent_for_choice` or `compare_choice`.
    pub id: String,
    /// Plain text written by the core. Show it as is.
    pub label: String,
    pub kind: ChipKind,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct IntentOptions {
    /// The derived option and the two decoys in random order, then "Not sure". Keep the order.
    pub chips: Vec<IntentChip>,
    /// What the request does, as a sentence, for the lines under a decoy or "Not sure".
    pub does: String,
    /// The same, short, for the sheet's "What it does" row.
    pub row: String,
}

/// What comparing a picked option with the request found.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChoiceResult {
    /// Put this in `SignContext.intent` for `prepare` and `sign`.
    pub intent: Intent,
    /// `Acknowledged` for the derived option, `Mismatch` for a decoy, `Unsure` for "not sure".
    pub status: Option<IntentResult>,
    /// The request needs the hold gesture: a caution, or a guarded call.
    pub hold_required: bool,
    /// The request cannot be signed as it stands, a mismatch included; the user has to pick
    /// again or turn back.
    pub blocked: bool,
    pub prepared: Prepared,
}

// Never signed: the options and the preview only read the request, so any signer fills the slot.
const PREVIEW_SIGNER: core::Signer = core::Signer::Derived { index: 0 };

fn now() -> Result<u64, SignError> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .map_err(|_| SignError::Internal)
}

/// The options for `request`, or `None` when it gets none (a message, an order, an unknown
/// call): then there is no intent step and the request is prepared without one.
#[uniffi::export]
pub fn intent_options(
    request: SignRequest,
    from: String,
) -> Result<Option<IntentOptions>, SignError> {
    guarded(|| {
        let request: core::SignRequest = request.to_core(PREVIEW_SIGNER)?;
        let options = core::intent_options(&request, parse_address(&from)?, now()?)?;
        Ok(options.map(|options| IntentOptions {
            does: options.does,
            row: options.row,
            chips: options
                .chips
                .into_iter()
                .map(|chip| IntentChip {
                    id: chip.id,
                    label: chip.label,
                    kind: chip.kind.into(),
                })
                .collect(),
        }))
    })
}

/// The intent a picked option stands for. Refused for an id this request was not offered.
#[uniffi::export]
pub fn intent_for_choice(
    request: SignRequest,
    from: String,
    chip_id: String,
) -> Result<Intent, SignError> {
    guarded(|| {
        let request: core::SignRequest = request.to_core(PREVIEW_SIGNER)?;
        Ok(core::intent_for_choice(&request, parse_address(&from)?, now()?, &chip_id)?.into())
    })
}

/// Picks `chip_id` and runs the same policy as `summarize` with it as the intent.
#[uniffi::export]
pub fn compare_choice(
    request: SignRequest,
    verdicts: Vec<Verdict>,
    context: SignContext,
    from: String,
    chip_id: String,
) -> Result<ChoiceResult, SignError> {
    guarded(|| {
        let from = parse_address(&from)?;
        let mut inputs = Inputs::parse(&request, &verdicts, &context, PREVIEW_SIGNER)?;
        let intent = core::intent_for_choice(&inputs.request, from, now()?, &chip_id)?;
        inputs.context.intent = Some(intent.clone());
        let prepared = inputs.prepare(from)?;
        Ok(ChoiceResult {
            intent: intent.into(),
            status: prepared.summary.intent_status,
            hold_required: matches!(
                prepared.outcome,
                PolicyOutcome::Caution { .. } | PolicyOutcome::Guarded { .. }
            ),
            blocked: matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            prepared,
        })
    })
}
