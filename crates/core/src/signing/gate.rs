use alloy_primitives::Address;

use super::ConfirmGate;
use crate::policy::{
    PolicyOutcome, PrepareInputs, SignContext, SignError, SignRequest, VaultRef, Verdict, prepare,
};
use crate::signed_response::TrustAnchor;

/// The policy layer as the gate in front of a signature. It rebuilds the sheet from the same
/// inputs `prepare` took and releases the confirmation digest only for an outcome that can be
/// signed and a confirmation that is for exactly that sheet.
pub struct PolicyGate<'a> {
    pub verdicts: &'a [Verdict],
    pub context: &'a SignContext,
    pub anchor: &'a TrustAnchor,
    /// The later of the system clock and the newest block timestamp.
    pub now: u64,
    /// The confirmation digest the user was shown and confirmed.
    pub confirmed: &'a [u8],
}

impl ConfirmGate for PolicyGate<'_> {
    type Denied = SignError;

    fn confirm_digest(
        &self,
        request: &SignRequest,
        signer: Address,
    ) -> Result<[u8; 32], SignError> {
        let prepared = prepare(&PrepareInputs {
            request,
            verdicts: self.verdicts,
            context: self.context,
            from: signer,
            anchor: self.anchor,
            now: self.now,
        })?;
        // A blocked or refused outcome stops here, and so does a digest that is not this sheet's.
        prepared.authorise(self.confirmed)?;
        Ok(prepared.confirm_digest)
    }

    fn vaults(&self) -> &[VaultRef] {
        &self.context.vaults
    }

    fn requires_password(&self, request: &SignRequest, signer: Address) -> bool {
        prepare(&PrepareInputs {
            request,
            verdicts: self.verdicts,
            context: self.context,
            from: signer,
            anchor: self.anchor,
            now: self.now,
        })
        .is_ok_and(|prepared| matches!(prepared.outcome, PolicyOutcome::Guarded { .. }))
    }
}
