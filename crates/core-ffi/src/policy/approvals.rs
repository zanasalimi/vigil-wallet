//! Revoke and approval-limiting entry points. The app names what to revoke; the core builds
//! the bytes, so nothing a server returns can shape them.

use vigil_core::approvals as core;

use super::request::{parse_address, parse_amount};
use super::{ReasonCode, SignError, guarded};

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

/// Replaces the amount of an exact, unlimited ERC-20 `approve(spender, amount)` transaction
/// that carries no value. The caller has to simulate and prepare the result again.
#[uniffi::export]
pub fn limit_approval(tx: Vec<u8>, amount: String) -> Result<Vec<u8>, SignError> {
    guarded(|| core::limit_approval(&tx, parse_amount(&amount)?).map_err(|_| malformed()))
}
