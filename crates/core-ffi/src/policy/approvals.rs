//! Revoke and approval-limiting entry points. The app names what to revoke; the core builds
//! the bytes, so nothing a server returns can shape them.

use vigil_core::approvals as core;

use super::request::{parse_address, parse_amount};
use super::{ReasonCode, SignError};
use crate::guard::guarded;

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum RevokeTarget {
    Erc20 {
        token: String,
        spender: String,
    },
    Erc721Token {
        token: String,
        token_id: String,
    },
    /// ERC-721 and ERC-1155.
    OperatorAll {
        token: String,
        operator: String,
    },
    /// `permit2` must equal the compiled Permit2 address.
    Permit2 {
        permit2: String,
        token: String,
        spender: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RevokeCall {
    /// EIP-55.
    pub to: String,
    pub data: Vec<u8>,
}

fn malformed() -> SignError {
    SignError::Refused {
        reasons: vec![ReasonCode::MalformedInput],
    }
}

impl TryFrom<&RevokeTarget> for core::RevokeTarget {
    type Error = SignError;

    fn try_from(target: &RevokeTarget) -> Result<Self, SignError> {
        Ok(match target {
            RevokeTarget::Erc20 { token, spender } => Self::Erc20 {
                token: parse_address(token)?,
                spender: parse_address(spender)?,
            },
            RevokeTarget::Erc721Token { token, token_id } => Self::Erc721Token {
                token: parse_address(token)?,
                token_id: parse_amount(token_id)?,
            },
            RevokeTarget::OperatorAll { token, operator } => Self::OperatorAll {
                token: parse_address(token)?,
                operator: parse_address(operator)?,
            },
            RevokeTarget::Permit2 {
                permit2,
                token,
                spender,
            } => Self::Permit2 {
                permit2: parse_address(permit2)?,
                token: parse_address(token)?,
                spender: parse_address(spender)?,
            },
        })
    }
}

/// The only way the app builds a revoke. The result is exactly one of `approve(spender, 0)`,
/// `approve(0x0, tokenId)`, `setApprovalForAll(operator, false)` and Permit2's
/// `approve(token, spender, 0, 0)`.
#[uniffi::export]
pub fn revoke_call(target: RevokeTarget) -> Result<RevokeCall, SignError> {
    guarded(|| {
        let call = core::revoke_call(&(&target).try_into()?).map_err(|_| malformed())?;
        Ok(RevokeCall {
            to: call.to.to_string(),
            data: call.data,
        })
    })
}

/// The call that moves the owner's Permit2 nonce forward by a random distance, which kills the
/// permits signed for the nonces it passes and that a Permit2 revoke leaves valid. A permit for
/// the nonce it lands on stays usable. `current_nonce` is what Permit2 reports for the owner, token and
/// spender; the caller reads it from the chain.
#[uniffi::export]
pub fn permit2_invalidate_call(
    permit2: String,
    token: String,
    spender: String,
    current_nonce: String,
) -> Result<RevokeCall, SignError> {
    guarded(|| {
        let call = core::permit2_invalidate_call(
            parse_address(&permit2)?,
            parse_address(&token)?,
            parse_address(&spender)?,
            parse_amount(&current_nonce)?,
        )
        .map_err(|_| malformed())?;
        Ok(RevokeCall {
            to: call.to.to_string(),
            data: call.data,
        })
    })
}

/// One read the app makes of Permit2 before a permit is signed.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Permit2Query {
    pub token: String,
    pub spender: String,
    /// The contract to call.
    pub to: String,
    pub data: Vec<u8>,
}

/// The reads a Permit2 allowance permit needs: one `allowance` call per token it names, for the
/// account that would sign. Empty for any other request. The app sends them and hands the raw
/// answers back in the sign context; it does not read them.
#[uniffi::export]
pub fn permit2_allowance_reads(
    json: Vec<u8>,
    chain_id: u64,
    owner: String,
) -> Result<Vec<Permit2Query>, SignError> {
    guarded(|| {
        let reads = core::permit2_allowance_reads(&json, chain_id, parse_address(&owner)?)
            .map_err(|_| malformed())?;
        Ok(reads
            .into_iter()
            .map(|read| Permit2Query {
                token: read.token.to_string(),
                spender: read.spender.to_string(),
                to: read.to.to_string(),
                data: read.data,
            })
            .collect())
    })
}

/// The call that sets a new, bounded ERC-20 allowance, `approve(spender, amount)`, in the same
/// shape as a revoke so it is signed and summarised the same way. `amount` is a decimal string;
/// zero (a revoke), the zero spender and any amount at or above the broad-grant line are
/// refused. `decimals` are the token's, for a token the core does not list.
#[uniffi::export]
pub fn limit_approve_call(
    chain_id: u64,
    token: String,
    spender: String,
    amount: String,
    decimals: Option<u8>,
) -> Result<RevokeCall, SignError> {
    guarded(|| {
        let call = core::limit_approve_call(
            chain_id,
            parse_address(&token)?,
            parse_address(&spender)?,
            parse_amount(&amount)?,
            decimals,
        )
        .map_err(|_| malformed())?;
        Ok(RevokeCall {
            to: call.to.to_string(),
            data: call.data,
        })
    })
}

/// Replaces the amount of an exact, unlimited ERC-20 `approve(spender, amount)` transaction
/// that carries no value. `decimals` are the token's, from the server's facts, for a token the
/// core does not list. The caller has to simulate and prepare the result again.
#[uniffi::export]
pub fn limit_approval(
    tx: Vec<u8>,
    amount: String,
    decimals: Option<u8>,
) -> Result<Vec<u8>, SignError> {
    guarded(|| {
        core::limit_approval_with_decimals(&tx, parse_amount(&amount)?, decimals)
            .map_err(|_| malformed())
    })
}

/// Whether an allowance is broad enough that the wallet offers to narrow it. The same line the
/// server's risk rules draw, so an offer and a red verdict agree.
#[uniffi::export]
pub fn is_broad_grant(
    chain_id: u64,
    token: String,
    amount: String,
    decimals: Option<u8>,
) -> Result<bool, SignError> {
    guarded(|| {
        let token = parse_address(&token)?;
        Ok(vigil_core::grants::is_broad_grant_with_decimals(
            chain_id,
            token,
            parse_amount(&amount)?,
            decimals,
        ))
    })
}

/// The name the core's verified contract registry gives `address` on `chain_id`, such as
/// "Uniswap". Only that registry names a contract: a name a dapp or the app supplies is never
/// passed in, and an address that is not listed for the chain, or is not an address, has none.
#[uniffi::export]
pub fn contract_name(chain_id: u64, address: String) -> Option<String> {
    let address = parse_address(&address).ok()?;
    vigil_core::decode::contract_name(chain_id, address).map(str::to_owned)
}
