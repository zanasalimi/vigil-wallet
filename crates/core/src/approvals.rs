//! The only code that builds a revoke or narrows an approval. A server row names a token and a
//! spender; the bytes come from here, so a hostile row cannot choose what the user signs.

use alloy_primitives::{Address, U256};

use crate::decode::{
    Call, DecodeContext, PERMIT2, ReasonCode, Refusal, TypedDataKind, decode_calldata,
    decode_typed_data, selectors, transaction_fields,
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

/// Permit2 refuses a nonce jump larger than this.
pub const PERMIT2_NONCE_JUMP: u64 = 65_535;
/// The landing nonce is drawn from `PERMIT2_MIN_JUMP..=PERMIT2_MAX_JUMP` above the current one.
/// A permit is valid only for the nonce Permit2 holds, so the nonce the owner is moved to is
/// the one permit that comes alive. It must not be a value a phisher can guess and have signed
/// ahead of time, which rules out the largest jump and the next few nonces.
pub const PERMIT2_MIN_JUMP: u64 = 16_384;
pub const PERMIT2_MAX_JUMP: u64 = PERMIT2_NONCE_JUMP - 1;

/// `invalidateNonces(address,address,uint48)` of Permit2's AllowanceTransfer.
const INVALIDATE_NONCES: [u8; 4] = [0x65, 0xd9, 0x72, 0x3c];
const NONCE_BITS: usize = 48;

/// The call that moves the owner's Permit2 nonce for `spender` on `token` forward by a random
/// distance. Revoking a Permit2 allowance only zeroes what is set now: a signed `PermitSingle`
/// can still be submitted later, by anyone, and sets the allowance again. A permit is valid only
/// for the nonce it names and the nonce Permit2 holds, so every permit signed for a nonce the
/// jump passes over is dead.
///
/// A permit signed for the nonce the jump lands on is not dead, it becomes the one valid permit.
/// A random landing keeps a phisher from choosing that nonce in advance, but cannot rule it out:
/// the interface says so plainly instead of promising that every permit has ended.
///
/// `current_nonce` is the nonce Permit2 reports for the owner, token and spender, read from the
/// chain by the caller.
///
/// # Errors
///
/// `malformed_input` for a contract other than the compiled Permit2, for a nonce that leaves no
/// room below 48 bits, and when the system cannot provide random bytes.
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
    let room = limit
        .checked_sub(current_nonce)
        .and_then(|room| u64::try_from(room).ok())
        .filter(|room| *room > 0)
        .ok_or_else(Refusal::malformed)?;
    let longest = room.min(PERMIT2_MAX_JUMP);
    let shortest = PERMIT2_MIN_JUMP.min(longest);
    let jump = random_in(shortest, longest)?;
    // The checks above bound the sum by the 48-bit limit.
    let new_nonce = current_nonce
        .checked_add(U256::from(jump))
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

/// `allowance(address,address,address)` of Permit2's AllowanceTransfer.
const ALLOWANCE: [u8; 4] = [0x92, 0x7d, 0xa1, 0x05];

/// A read of Permit2's allowance for one token and spender of a permit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Permit2Query {
    pub token: Address,
    pub spender: Address,
    pub to: Address,
    pub data: Vec<u8>,
}

/// The reads a Permit2 allowance permit needs before it can be signed: one `allowance` call per
/// token it names, for the owner who would sign. Empty for any other request. The caller
/// sends them to the chain and hands the answers back unread, so the nonce is judged here.
///
/// # Errors
///
/// The refusal of the typed-data decoder when the document cannot be read or names another
/// chain.
pub fn permit2_allowance_reads(
    json: &[u8],
    chain_id: u64,
    owner: Address,
) -> Result<Vec<Permit2Query>, Refusal> {
    let summary = decode_typed_data(&DecodeContext::new(chain_id, 0, owner), json)?;
    let Some(typed) = summary.typed_data else {
        return Ok(Vec::new());
    };
    if !matches!(
        typed.kind,
        TypedDataKind::Permit2Single | TypedDataKind::Permit2Batch
    ) {
        return Ok(Vec::new());
    }
    let mut out: Vec<Permit2Query> = Vec::new();
    for grant in &typed.grants {
        if out
            .iter()
            .any(|q| q.token == grant.token && q.spender == grant.spender)
        {
            continue;
        }
        out.push(Permit2Query {
            token: grant.token,
            spender: grant.spender,
            to: PERMIT2,
            data: words(
                ALLOWANCE,
                &[
                    address_word(owner),
                    address_word(grant.token),
                    address_word(grant.spender),
                ],
            ),
        });
    }
    Ok(out)
}

/// The nonce in an `allowance` answer: three words, the last a clean 48-bit number.
pub(crate) fn permit2_nonce_of(result: &[u8]) -> Option<U256> {
    let (_, nonce) = result.split_at_checked(64)?;
    let (high, _) = nonce.split_at_checked(26)?;
    (nonce.len() == 32 && high.iter().all(|b| *b == 0)).then(|| U256::from_be_slice(nonce))
}

/// A value in `low..=high` from the operating system's random source. The bias of the modulo is
/// below one part in 2^32 of the range, which does not matter for a value that only has to be
/// unguessable by a third party.
fn random_in(low: u64, high: u64) -> Result<u64, Refusal> {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).map_err(|_| Refusal::malformed())?;
    let span = high - low + 1;
    Ok(low + u64::from_be_bytes(bytes) % span)
}

/// The call that sets a new, bounded ERC-20 allowance: exactly `approve(spender, amount)`. It is
/// what the wallet offers when an alert says a spender was just given more than it needs.
/// `decimals` are the token's, from the server's facts, for a token the core does not list.
///
/// # Errors
///
/// `malformed_input` for the zero spender, for a zero amount (that is a revoke, which has its own
/// builder) and for an amount at or above the broad-grant line, because a limit has to limit.
pub fn limit_approve_call(
    chain_id: u64,
    token: Address,
    spender: Address,
    amount: U256,
    decimals: Option<u8>,
) -> Result<RevokeCall, Refusal> {
    if spender.is_zero()
        || amount.is_zero()
        || is_broad_grant_with_decimals(chain_id, token, amount, decimals)
    {
        return Err(Refusal::malformed());
    }
    Ok(RevokeCall {
        to: token,
        data: words(
            selectors::APPROVE,
            &[address_word(spender), amount.to_be_bytes::<32>()],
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
