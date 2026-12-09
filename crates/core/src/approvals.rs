//! The only code that builds a revoke or narrows an approval. A server row names a token and a
//! spender; the bytes come from here, so a hostile row cannot choose what the user signs.

use alloy_primitives::{Address, U256};

use crate::decode::{
    Call, PERMIT2, ReasonCode, Refusal, decode_calldata, selectors, transaction_fields,
};
use crate::grants::is_broad_grant_with_decimals;

/// What to take away.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RevokeTarget {
    Erc20 {
        token: Address,
        spender: Address,
    },
    Erc721Token {
        token: Address,
        token_id: U256,
    },
    /// ERC-721 and ERC-1155 operator approval for the whole collection.
    OperatorAll {
        token: Address,
        operator: Address,
    },
    Permit2 {
        permit2: Address,
        token: Address,
        spender: Address,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RevokeCall {
    pub to: Address,
    pub data: Vec<u8>,
}

fn words(selector: [u8; 4], args: &[[u8; 32]]) -> Vec<u8> {
    let mut data = selector.to_vec();
    for arg in args {
        data.extend_from_slice(arg);
    }
    data
}

fn address_word(address: Address) -> [u8; 32] {
    address.into_word().0
}

/// The calldata of exactly one of four calls: `approve(spender, 0)`, `approve(0x0, tokenId)`,
/// `setApprovalForAll(operator, false)` and Permit2's `approve(token, spender, 0, 0)`.
///
/// # Errors
///
/// `malformed_input` when a Permit2 revoke names a contract other than the compiled Permit2.
pub fn revoke_call(target: &RevokeTarget) -> Result<RevokeCall, Refusal> {
    Ok(match *target {
        RevokeTarget::Erc20 { token, spender } => RevokeCall {
            to: token,
            data: words(selectors::APPROVE, &[address_word(spender), [0; 32]]),
        },
        RevokeTarget::Erc721Token { token, token_id } => RevokeCall {
            to: token,
            data: words(selectors::APPROVE, &[[0; 32], token_id.to_be_bytes::<32>()]),
        },
        RevokeTarget::OperatorAll { token, operator } => RevokeCall {
            to: token,
            data: words(
                selectors::SET_APPROVAL_FOR_ALL,
                &[address_word(operator), [0; 32]],
            ),
        },
        RevokeTarget::Permit2 {
            permit2,
            token,
            spender,
        } => {
            if permit2 != PERMIT2 {
                return Err(Refusal::malformed());
            }
            RevokeCall {
                to: permit2,
                data: words(
                    selectors::PERMIT2_APPROVE,
                    &[address_word(token), address_word(spender), [0; 32], [0; 32]],
                ),
            }
        }
    })
}

/// Permit2 refuses a nonce jump larger than this, and a smaller jump would leave a permit the
/// owner signed for a later nonce usable, so it is always taken in full.
pub const PERMIT2_NONCE_JUMP: u64 = 65_535;

/// `invalidateNonces(address,address,uint48)` of Permit2's AllowanceTransfer.
const INVALIDATE_NONCES: [u8; 4] = [0x65, 0xd9, 0x72, 0x3c];
const NONCE_BITS: usize = 48;

/// The call that ends every permit the owner has signed for `spender` on `token` and not yet
/// used. Revoking a Permit2 allowance only zeroes what is set now: a signed `PermitSingle` can
/// still be submitted later, by anyone, and sets the allowance again. A permit is valid only for
/// the nonce it names, so moving the nonce forward kills all of them.
///
/// `current_nonce` is the nonce Permit2 reports for the owner, token and spender, read from the
/// chain by the caller.
///
/// # Errors
///
/// `malformed_input` for a contract other than the compiled Permit2, and for a nonce that
/// would not still fit in 48 bits after the jump.
pub fn permit2_invalidate_call(
    permit2: Address,
    token: Address,
    spender: Address,
    current_nonce: U256,
) -> Result<RevokeCall, Refusal> {
    if permit2 != PERMIT2 {
        return Err(Refusal::malformed());
    }
    let limit = (U256::from(1u8) << NONCE_BITS) - U256::from(1u8);
    let new_nonce = current_nonce
        .checked_add(U256::from(PERMIT2_NONCE_JUMP))
        .filter(|next| *next <= limit)
        .ok_or_else(Refusal::malformed)?;
    Ok(RevokeCall {
        to: permit2,
        data: words(
            INVALIDATE_NONCES,
            &[
                address_word(token),
                address_word(spender),
                new_nonce.to_be_bytes::<32>(),
            ],
        ),
    })
}

/// Replaces the amount of an exact ERC-20 `approve(spender, amount)` transaction that carries
/// no value and asks for a broad amount (see [`is_broad_grant`](crate::grants::is_broad_grant)).
/// The amount is a whole word at a fixed place in the transaction, so the rest stays byte for
/// byte as it was. The caller has to simulate and prepare the result again.
///
/// # Errors
///
/// `malformed_input` for anything else, and for a new amount that is itself a broad grant.
pub fn limit_approval(tx: &[u8], amount: U256) -> Result<Vec<u8>, Refusal> {
    limit_approval_with_decimals(tx, amount, None)
}

/// [`limit_approval`] for a caller that knows the decimals of a token the core does not list, so
/// the grant is judged at the same line the server used when it flagged it.
///
/// # Errors
///
/// As [`limit_approval`].
pub fn limit_approval_with_decimals(
    tx: &[u8],
    amount: U256,
    decimals: Option<u8>,
) -> Result<Vec<u8>, Refusal> {
    const APPROVE_LEN: usize = 4 + 64;
    let fields = transaction_fields(tx)?;
    let token = fields.to.unwrap_or(Address::ZERO);
    let is_broad = |value| is_broad_grant_with_decimals(fields.chain_id, token, value, decimals);
    let unlimited = matches!(
        decode_calldata(&fields.data),
        Call::Approve { spender, value } if !spender.is_zero() && is_broad(value)
    );
    if fields.to.is_none()
        || !fields.value.is_zero()
        || fields.data.len() != APPROVE_LEN
        || !unlimited
        || is_broad(amount)
    {
        return Err(Refusal::new(ReasonCode::MalformedInput));
    }
    let mut at = tx
        .windows(APPROVE_LEN)
        .enumerate()
        .filter(|(_, w)| *w == fields.data);
    let (start, _) = at.next().ok_or_else(Refusal::malformed)?;
    if at.next().is_some() {
        return Err(Refusal::malformed());
    }
    let mut limited = tx.to_vec();
    let amount_at = start + APPROVE_LEN - 32;
    limited
        .get_mut(amount_at..start + APPROVE_LEN)
        .ok_or_else(Refusal::malformed)?
        .copy_from_slice(&amount.to_be_bytes::<32>());
    Ok(limited)
}
