use alloy_primitives::{Address, U256};

use super::rlp::{self, Node};
use super::summary::{Delegation, ReasonCode, Refusal, Severity, Summary, SummaryKind};
use super::{DecodeContext, MAX_INPUT_BYTES};
use crate::eip7702;

/// Decodes an EIP-7702 authorisation tuple, `rlp([chain_id, address, nonce])`: the payload
/// that follows the `0x05` magic byte when it is signed.
pub fn decode_authorization(ctx: &DecodeContext<'_>, rlp_bytes: &[u8]) -> Result<Summary, Refusal> {
    if rlp_bytes.len() > MAX_INPUT_BYTES {
        return Err(Refusal::new(ReasonCode::InputTooLarge));
    }
    let [chain_id, delegate, nonce] = rlp::list(rlp_bytes)?[..] else {
        return Err(Refusal::malformed());
    };
    let mut summary = Summary::new(SummaryKind::Authorization);
    describe(
        ctx,
        chain_id.uint()?,
        delegate.address()?,
        nonce.u64()?,
        &mut summary,
    )?;
    Ok(summary)
}

pub(super) fn describe_node(
    ctx: &DecodeContext<'_>,
    node: Node<'_>,
    out: &mut Summary,
) -> Result<(), Refusal> {
    let fields = node.list()?;
    // Signed tuples inside a transaction also carry y-parity, r and s.
    if fields.len() != 3 && fields.len() != 6 {
        return Err(Refusal::malformed());
    }
    let field = |i: usize| fields.get(i).copied().ok_or_else(Refusal::malformed);
    describe(
        ctx,
        field(0)?.uint()?,
        field(1)?.address()?,
        field(2)?.u64()?,
        out,
    )
}

/// Pointing an account at the zero address clears a delegation, which is always safe and is
/// the only way to undo a malicious one, so it is allowed without an allow-list entry.
fn describe(
    ctx: &DecodeContext<'_>,
    chain_id: U256,
    delegate: Address,
    nonce: u64,
    out: &mut Summary,
) -> Result<(), Refusal> {
    if !chain_id.is_zero() && chain_id != U256::from(ctx.chain_id) {
        return Err(Refusal::new(ReasonCode::ChainIdMismatch));
    }
    if !eip7702::permits(ctx.eip7702_allow_list, &delegate) {
        return Err(Refusal::new(ReasonCode::Eip7702NotAllowed));
    }
    out.delegations.push(Delegation {
        delegate,
        chain_id,
        nonce,
        clears: delegate.is_zero(),
    });
    if delegate.is_zero() {
        out.info(format!(
            "Removes the code delegation from your account (authorisation nonce {nonce})"
        ));
        return Ok(());
    }
    out.flag(
        Severity::Caution,
        ReasonCode::Eip7702Delegation,
        format!(
            "Makes your account run the code of {delegate} (authorisation nonce {nonce}); every call to your account is handled by it"
        ),
    );
    if chain_id.is_zero() {
        out.flag(
            Severity::Caution,
            ReasonCode::Eip7702AnyChain,
            "This authorisation is valid on every network, not only this one",
        );
    }
    Ok(())
}
