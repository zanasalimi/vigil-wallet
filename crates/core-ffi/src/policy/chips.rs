//! The options the signing sheet offers for "What were you trying to do?". The core writes
//! every label from the request's own bytes and rebuilds the picked option from them again at
//! `prepare` and `sign`, so a pick cannot be swapped for another between the comparison and
//! the signature: the confirmation digest covers it.

use std::time::{SystemTime, UNIX_EPOCH};

use vigil_core::policy as core;

use super::request::{Intent, SignRequest, VaultRef};
#[cfg(feature = "signer")]
use super::summary::PolicyOutcome;
use super::summary::{IntentResult, Prepared};
use super::{SignError, parse_address};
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
    /// Opaque; hand it back to `intent_for_choice` or to the session when comparing a pick.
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

// The options only read the request, so any signer fills the slot. A comparison is different:
// the confirmation digest covers the signer, so it runs on `Session::compare_choice`, with the
// wallet the request names.
const PREVIEW_SIGNER: core::Signer = core::Signer::Derived { index: 0 };

pub(crate) fn now() -> Result<u64, SignError> {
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
    vaults: Vec<VaultRef>,
) -> Result<Option<IntentOptions>, SignError> {
    guarded(|| {
        let request: core::SignRequest = request.to_core(PREVIEW_SIGNER)?;
        let options = core::intent_options(
            &request,
            parse_address(&from)?,
            now()?,
            &core_vaults(&vaults)?,
        )?;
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
    vaults: Vec<VaultRef>,
    chip_id: String,
) -> Result<Intent, SignError> {
    guarded(|| {
        let request: core::SignRequest = request.to_core(PREVIEW_SIGNER)?;
        Ok(core::intent_for_choice(
            &request,
            parse_address(&from)?,
            now()?,
            &core_vaults(&vaults)?,
            &chip_id,
        )?
        .into())
    })
}

/// The install's own vault list, which is what lets the core call a request a withdrawal from
/// "your vault" instead of a call to an unknown contract.
fn core_vaults(vaults: &[VaultRef]) -> Result<Vec<core::VaultRef>, SignError> {
    vaults.iter().map(core::VaultRef::try_from).collect()
}

/// The result of picking `chip_id`: the same policy as `prepare`, with the pick as the intent.
#[cfg(feature = "signer")]
pub(crate) fn choice_result(prepared: Prepared, intent: core::Intent) -> ChoiceResult {
    ChoiceResult {
        intent: intent.into(),
        status: prepared.summary.intent_status,
        hold_required: matches!(
            prepared.outcome,
            PolicyOutcome::Caution { .. } | PolicyOutcome::Guarded { .. }
        ),
        blocked: matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
        prepared,
    }
}
