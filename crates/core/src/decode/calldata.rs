use std::cell::Cell;

use alloy_primitives::{Address, U256};

use super::abi::Args;
use super::summary::{DecodedCall, ReasonCode, Severity, Summary, TypedField};
use super::text::{amount_or_unlimited, broad_grant_warning, is_far_future, is_never, raw_preview};
use super::{DecodeContext, MAX_CALL_DEPTH};
use crate::grants::is_broad_grant;
use crate::tokens;

/// Function selectors recognised by the decoder. A test recomputes each one from its
/// signature so a typo cannot ship.
pub mod selectors {
    pub const TRANSFER: [u8; 4] = [0xa9, 0x05, 0x9c, 0xbb];
    pub const TRANSFER_FROM: [u8; 4] = [0x23, 0xb8, 0x72, 0xdd];
    pub const APPROVE: [u8; 4] = [0x09, 0x5e, 0xa7, 0xb3];
    pub const INCREASE_ALLOWANCE: [u8; 4] = [0x39, 0x50, 0x93, 0x51];
    pub const SET_APPROVAL_FOR_ALL: [u8; 4] = [0xa2, 0x2c, 0xb4, 0x65];
    pub const AUTHORIZE_OPERATOR: [u8; 4] = [0x95, 0x9b, 0x8c, 0x3f];
    pub const REVOKE_OPERATOR: [u8; 4] = [0xfa, 0xd8, 0xb3, 0x2a];
    pub const ERC721_SAFE_TRANSFER_FROM: [u8; 4] = [0x42, 0x84, 0x2e, 0x0e];
    pub const ERC721_SAFE_TRANSFER_FROM_DATA: [u8; 4] = [0xb8, 0x8d, 0x4f, 0xde];
    pub const ERC1155_SAFE_TRANSFER_FROM: [u8; 4] = [0xf2, 0x42, 0x43, 0x2a];
    pub const ERC1155_SAFE_BATCH_TRANSFER_FROM: [u8; 4] = [0x2e, 0xb2, 0xc2, 0xd6];
    pub const MULTICALL: [u8; 4] = [0xac, 0x96, 0x50, 0xd8];
    pub const MULTICALL_DEADLINE: [u8; 4] = [0x5a, 0xe4, 0x01, 0xdc];
    pub const MULTICALL_PREVIOUS_BLOCKHASH: [u8; 4] = [0x1f, 0x04, 0x64, 0xd1];
    pub const MULTICALL3_AGGREGATE: [u8; 4] = [0x25, 0x2d, 0xba, 0x42];
    pub const MULTICALL3_TRY_AGGREGATE: [u8; 4] = [0xbc, 0xe3, 0x8b, 0xd7];
    pub const MULTICALL3_AGGREGATE3: [u8; 4] = [0x82, 0xad, 0x56, 0xcb];
    pub const MULTICALL3_AGGREGATE3_VALUE: [u8; 4] = [0x17, 0x4d, 0xea, 0x71];
    pub const PERMIT2_APPROVE: [u8; 4] = [0x87, 0x51, 0x7c, 0x45];
    pub const PERMIT2_INVALIDATE_NONCES: [u8; 4] = [0x65, 0xd9, 0x72, 0x3c];
    pub const PERMIT2_INVALIDATE_UNORDERED: [u8; 4] = [0x3f, 0xf9, 0xdc, 0xb1];
    pub const PERMIT2_PERMIT_SINGLE: [u8; 4] = [0x2b, 0x67, 0xb5, 0x70];
    pub const PERMIT2_PERMIT_BATCH: [u8; 4] = [0x2a, 0x2d, 0x80, 0xd1];
    pub const PERMIT2_TRANSFER_FROM: [u8; 4] = [0x36, 0xc7, 0x85, 0x16];
    pub const PERMIT2_TRANSFER_FROM_BATCH: [u8; 4] = [0x0d, 0x58, 0xb1, 0xdb];
    pub const SAFE_MULTI_SEND: [u8; 4] = [0x8d, 0x80, 0xff, 0x0a];
    pub const SAFE_ENABLE_MODULE: [u8; 4] = [0x61, 0x0b, 0x59, 0x25];
    pub const SAFE_DISABLE_MODULE: [u8; 4] = [0xe0, 0x09, 0xcf, 0xde];
    pub const SAFE_SET_GUARD: [u8; 4] = [0xe1, 0x9a, 0x9d, 0xd9];
    pub const SAFE_SET_FALLBACK_HANDLER: [u8; 4] = [0xf0, 0x8a, 0x03, 0x23];
    pub const SAFE_CHANGE_THRESHOLD: [u8; 4] = [0x69, 0x4e, 0x80, 0xc3];
    pub const SAFE_ADD_OWNER_WITH_THRESHOLD: [u8; 4] = [0x0d, 0x58, 0x2f, 0x13];
    pub const SAFE_REMOVE_OWNER: [u8; 4] = [0xf8, 0xdc, 0x5d, 0xd9];
    pub const SAFE_SWAP_OWNER: [u8; 4] = [0xe3, 0x18, 0xb5, 0x2b];
    pub const DELAY_SET_TX_COOLDOWN: [u8; 4] = [0xeb, 0xb2, 0xb4, 0xa2];
    pub const DELAY_SET_TX_EXPIRATION: [u8; 4] = [0x9b, 0x56, 0xd5, 0xbe];
    pub const DELAY_TRANSFER_OWNERSHIP: [u8; 4] = [0xf2, 0xfd, 0xe3, 0x8b];
    pub const DELAY_RENOUNCE_OWNERSHIP: [u8; 4] = [0x71, 0x50, 0x18, 0xa6];
    pub const DELAY_SET_TARGET: [u8; 4] = [0x77, 0x6d, 0x1a, 0x01];
    pub const DELAY_SET_AVATAR: [u8; 4] = [0x08, 0x6c, 0xfc, 0xa8];
    pub const DELAY_SET_TX_NONCE: [u8; 4] = [0x46, 0xba, 0x23, 0x07];
    /// `execTransactionFromModule(address,uint256,bytes,uint8)`: how a withdrawal is queued in
    /// the Delay, and how any enabled module acts for a Safe.
    pub const MODULE_EXEC_TRANSACTION: [u8; 4] = [0x46, 0x87, 0x21, 0xa7];
    /// Safe `execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)`:
    /// runs a transaction the Safe's owners signed.
    pub const SAFE_EXEC_TRANSACTION: [u8; 4] = [0x6a, 0x76, 0x12, 0x02];
    pub const SWAP_ROUTER02_EXACT_INPUT_SINGLE: [u8; 4] = [0x04, 0xe4, 0x5a, 0xaf];
    /// Uniswap v3 position manager `collect((uint256,address,uint128,uint128))`.
    pub const POSITION_MANAGER_COLLECT: [u8; 4] = [0xfc, 0x6f, 0x78, 0x65];
}

/// One entry of a Permit2 allowance (`PermitDetails`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Permit2Details {
    pub token: Address,
    pub amount: U256,
    pub expiration: u64,
    pub nonce: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Permit2Transfer {
    pub from: Address,
    pub to: Address,
    pub amount: U256,
    pub token: Address,
}

/// A call wrapped inside a multicall.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Nested {
    /// `None` when the wrapper sends every call to the contract it was called on.
    pub target: Option<Address>,
    pub value: Option<U256>,
    pub call: Call,
}

/// One transaction packed into a Safe `multiSend` payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MultiSendTx {
    /// 0 is `CALL`, 1 is `DELEGATECALL`.
    pub operation: u8,
    pub to: Address,
    pub value: U256,
    pub call: Call,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SafeAdminFn {
    EnableModule,
    DisableModule,
    SetGuard,
    SetFallbackHandler,
    ChangeThreshold,
    AddOwnerWithThreshold,
    RemoveOwner,
    SwapOwner,
}

impl SafeAdminFn {
    pub const fn name(self) -> &'static str {
        match self {
            Self::EnableModule => "enableModule",
            Self::DisableModule => "disableModule",
            Self::SetGuard => "setGuard",
            Self::SetFallbackHandler => "setFallbackHandler",
            Self::ChangeThreshold => "changeThreshold",
            Self::AddOwnerWithThreshold => "addOwnerWithThreshold",
            Self::RemoveOwner => "removeOwner",
            Self::SwapOwner => "swapOwner",
        }
    }

    const fn plain_effect(self) -> &'static str {
        match self {
            Self::EnableModule => "Gives a module full control over the Safe",
            Self::DisableModule => "Removes a module from the Safe",
            Self::SetGuard => {
                "Installs a guard that can block or reshape every future Safe transaction"
            }
            Self::SetFallbackHandler => "Replaces the Safe's fallback handler",
            Self::ChangeThreshold => "Changes how many owners must approve Safe transactions",
            Self::AddOwnerWithThreshold => "Adds an owner to the Safe",
            Self::RemoveOwner => "Removes an owner from the Safe",
            Self::SwapOwner => "Replaces an owner of the Safe",
        }
    }
}

/// A setting of the Zodiac Delay module that protects a vault.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DelayFn {
    /// How long a queued transaction must wait.
    TxCooldown,
    /// How long a queued transaction stays executable.
    TxExpiration,
}

impl DelayFn {
    pub const fn name(self) -> &'static str {
        match self {
            Self::TxCooldown => "setTxCooldown",
            Self::TxExpiration => "setTxExpiration",
        }
    }

    const fn setting(self) -> &'static str {
        match self {
            Self::TxCooldown => "waiting period",
            Self::TxExpiration => "expiry window",
        }
    }
}

/// A setter that hands the Delay module to someone else or points it somewhere else. Whoever
/// controls these can set the cooldown to zero or make queued items run on a contract of their
/// choosing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DelayAdminFn {
    TransferOwnership,
    RenounceOwnership,
    SetTarget,
    SetAvatar,
}

impl DelayAdminFn {
    pub const fn name(self) -> &'static str {
        match self {
            Self::TransferOwnership => "transferOwnership",
            Self::RenounceOwnership => "renounceOwnership",
            Self::SetTarget => "setTarget",
            Self::SetAvatar => "setAvatar",
        }
    }

    const fn plain_effect(self) -> &'static str {
        match self {
            Self::TransferOwnership => {
                "Hands control of the vault's Delay module to another account"
            }
            Self::RenounceOwnership => "Leaves the vault's Delay module with no owner",
            Self::SetTarget => "Makes the vault's Delay module run its queue on another contract",
            Self::SetAvatar => "Points the vault's Delay module at another Safe",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arg {
    Address(Address),
    Uint(U256),
}

/// Calldata understood by the decoder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Call {
    /// No calldata at all.
    Empty,
    Transfer {
        to: Address,
        amount: U256,
    },
    /// ERC-20 `transferFrom`; ERC-721 shares the selector with a token id in `value`.
    TransferFrom {
        from: Address,
        to: Address,
        value: U256,
    },
    /// ERC-20 `approve`; ERC-721 shares the selector with a token id in `value`.
    Approve {
        spender: Address,
        value: U256,
    },
    IncreaseAllowance {
        spender: Address,
        added: U256,
    },
    SetApprovalForAll {
        operator: Address,
        approved: bool,
    },
    /// ERC-777: the operator may move every token of the holder, like `setApprovalForAll`.
    AuthorizeOperator {
        operator: Address,
    },
    RevokeOperator {
        operator: Address,
    },
    Erc721SafeTransferFrom {
        from: Address,
        to: Address,
        token_id: U256,
        data: Vec<u8>,
    },
    Erc1155SafeTransferFrom {
        from: Address,
        to: Address,
        id: U256,
        amount: U256,
        data: Vec<u8>,
    },
    Erc1155SafeBatchTransferFrom {
        from: Address,
        to: Address,
        ids: Vec<U256>,
        amounts: Vec<U256>,
    },
    Multicall {
        calls: Vec<Nested>,
    },
    Permit2Approve {
        token: Address,
        spender: Address,
        amount: U256,
        expiration: u64,
    },
    /// Moves the nonce of the signer's Permit2 allowance for `token` and `spender` forward, which
    /// ends every signed permit for that pair that has not been used yet.
    Permit2InvalidateNonces {
        token: Address,
        spender: Address,
        new_nonce: u64,
    },
    /// Marks the nonces in `mask` of word `word_pos` as used in Permit2's signature transfer,
    /// which ends every signed single-use permit that carries one of them.
    Permit2InvalidateUnorderedNonces {
        word_pos: U256,
        mask: U256,
    },
    Permit2Permit {
        owner: Address,
        details: Vec<Permit2Details>,
        spender: Address,
        sig_deadline: U256,
    },
    Permit2TransferFrom {
        transfers: Vec<Permit2Transfer>,
    },
    MultiSend {
        txs: Vec<MultiSendTx>,
    },
    SafeAdmin {
        function: SafeAdminFn,
        args: Vec<Arg>,
    },
    DelayConfig {
        function: DelayFn,
        value: U256,
    },
    /// A change of who owns the Delay or what it acts on.
    DelayAdmin {
        function: DelayAdminFn,
        /// The new owner, target or avatar; none for `renounceOwnership`.
        address: Option<Address>,
    },
    /// `setTxNonce`, which only moves the Delay past queued items.
    DelaySetTxNonce {
        nonce: U256,
    },
    /// `execTransactionFromModule`: the call a module makes through a Safe, or an item queued
    /// in a Delay.
    ModuleExec {
        to: Address,
        value: U256,
        data: Vec<u8>,
        operation: u8,
    },
    /// Safe `execTransaction`: a transaction the Safe's owners signed, sent by anyone. The
    /// signatures are left to the Safe; a gas refund pays `refund_receiver` from the Safe.
    SafeExec {
        to: Address,
        value: U256,
        data: Vec<u8>,
        operation: u8,
        safe_tx_gas: U256,
        base_gas: U256,
        gas_price: U256,
        gas_token: Address,
        refund_receiver: Address,
        signatures: Vec<u8>,
    },
    /// Uniswap v3 `exactInputSingle` on SwapRouter02.
    Swap {
        token_in: Address,
        token_out: Address,
        recipient: Address,
        amount_in: U256,
        min_out: U256,
    },
    /// Pays out the fees a liquidity position has earned.
    CollectFees {
        token_id: U256,
        recipient: Address,
    },
    /// A recognised call whose arguments are not canonically encoded. The inner call is what
    /// a contract built with the original ABI decoder would do with the same bytes.
    NonCanonical(Box<Call>),
    /// Nesting beyond [`MAX_CALL_DEPTH`]; the contents are not decoded.
    TooDeep,
    /// Selector not recognised, or arguments that do not match the known signature.
    Unknown {
        selector: Option<[u8; 4]>,
        data: Vec<u8>,
    },
}

/// Decodes calldata. Never fails: anything not understood becomes [`Call::Unknown`] with the
/// raw bytes, which is always shown as a caution.
pub fn decode_calldata(data: &[u8]) -> Call {
    decode_at(data, 0)
}

fn decode_at(data: &[u8], depth: usize) -> Call {
    if data.is_empty() {
        return Call::Empty;
    }
    let (Some(selector), Some(body)) = (
        data.get(..4).and_then(|s| <[u8; 4]>::try_from(s).ok()),
        data.get(4..),
    ) else {
        return unknown(data);
    };
    let non_canonical = Cell::new(false);
    let padded = pad_short_head(selector, body, &non_canonical);
    let body = padded.as_deref().unwrap_or(body);
    match decode_known(selector, Args::lenient(body, &non_canonical), depth) {
        Some(call) if non_canonical.get() => Call::NonCanonical(Box::new(call)),
        Some(call) => call,
        None => unknown(data),
    }
}

/// Words in the arguments of calls that have nothing but fixed-size arguments.
fn static_words(selector: [u8; 4]) -> Option<usize> {
    use selectors as s;
    Some(match selector {
        s::AUTHORIZE_OPERATOR | s::REVOKE_OPERATOR => 1,
        s::TRANSFER | s::APPROVE | s::INCREASE_ALLOWANCE | s::SET_APPROVAL_FOR_ALL => 2,
        s::TRANSFER_FROM | s::ERC721_SAFE_TRANSFER_FROM => 3,
        s::PERMIT2_APPROVE | s::PERMIT2_TRANSFER_FROM => 4,
        s::PERMIT2_INVALIDATE_NONCES => 3,
        s::PERMIT2_INVALIDATE_UNORDERED => 2,
        _ => return None,
    })
}

/// Contracts built before Solidity 0.5 do not check the calldata size and read missing bytes as
/// zero (WETH9 is one), so a cut-off approval still approves there. Only calls whose arguments
/// are all fixed-size are padded: offsets and lengths of dynamic arguments stay strict.
fn pad_short_head(selector: [u8; 4], body: &[u8], flag: &Cell<bool>) -> Option<Vec<u8>> {
    let size = static_words(selector)?.checked_mul(32)?;
    // A bare selector is a call with no arguments at all, which approves or sends nothing.
    if body.is_empty() || body.len() >= size {
        return None;
    }
    flag.set(true);
    let mut padded = body.to_vec();
    padded.resize(size, 0);
    Some(padded)
}

fn unknown(data: &[u8]) -> Call {
    Call::Unknown {
        selector: data.get(..4).and_then(|s| <[u8; 4]>::try_from(s).ok()),
        data: data.to_vec(),
    }
}

fn child(data: &[u8], depth: usize) -> Call {
    decode_at(data, depth + 1)
}

fn is_wrapper(selector: [u8; 4]) -> bool {
    use selectors as s;
    matches!(
        selector,
        s::MULTICALL
            | s::MULTICALL_DEADLINE
            | s::MULTICALL_PREVIOUS_BLOCKHASH
            | s::MULTICALL3_AGGREGATE
            | s::MULTICALL3_TRY_AGGREGATE
            | s::MULTICALL3_AGGREGATE3
            | s::MULTICALL3_AGGREGATE3_VALUE
            | s::SAFE_MULTI_SEND
    )
}

fn decode_known(selector: [u8; 4], a: Args<'_>, depth: usize) -> Option<Call> {
    use selectors as s;
    // A wrapper at the limit would put its contents one level too deep, hiding them.
    if depth >= MAX_CALL_DEPTH && is_wrapper(selector) {
        return Some(Call::TooDeep);
    }
    Some(match selector {
        s::TRANSFER => Call::Transfer {
            to: a.address(0)?,
            amount: a.uint(1)?,
        },
        s::TRANSFER_FROM => Call::TransferFrom {
            from: a.address(0)?,
            to: a.address(1)?,
            value: a.uint(2)?,
        },
        s::APPROVE => Call::Approve {
            spender: a.address(0)?,
            value: a.uint(1)?,
        },
        s::INCREASE_ALLOWANCE => Call::IncreaseAllowance {
            spender: a.address(0)?,
            added: a.uint(1)?,
        },
        s::SET_APPROVAL_FOR_ALL => Call::SetApprovalForAll {
            operator: a.address(0)?,
            approved: a.boolean(1)?,
        },
        s::AUTHORIZE_OPERATOR => Call::AuthorizeOperator {
            operator: a.address(0)?,
        },
        s::REVOKE_OPERATOR => Call::RevokeOperator {
            operator: a.address(0)?,
        },
        s::ERC721_SAFE_TRANSFER_FROM => Call::Erc721SafeTransferFrom {
            from: a.address(0)?,
            to: a.address(1)?,
            token_id: a.uint(2)?,
            data: Vec::new(),
        },
        s::ERC721_SAFE_TRANSFER_FROM_DATA => Call::Erc721SafeTransferFrom {
            from: a.address(0)?,
            to: a.address(1)?,
            token_id: a.uint(2)?,
            data: a.bytes(3)?.to_vec(),
        },
        s::ERC1155_SAFE_TRANSFER_FROM => Call::Erc1155SafeTransferFrom {
            from: a.address(0)?,
            to: a.address(1)?,
            id: a.uint(2)?,
            amount: a.uint(3)?,
            data: a.bytes(4)?.to_vec(),
        },
        s::ERC1155_SAFE_BATCH_TRANSFER_FROM => {
            let ids = a.uint_array(2)?;
            let amounts = a.uint_array(3)?;
            if ids.len() != amounts.len() {
                return None;
            }
            Call::Erc1155SafeBatchTransferFrom {
                from: a.address(0)?,
                to: a.address(1)?,
                ids,
                amounts,
            }
        }
        s::MULTICALL => uniswap_multicall(&a, 0, depth)?,
        s::MULTICALL_DEADLINE | s::MULTICALL_PREVIOUS_BLOCKHASH => uniswap_multicall(&a, 1, depth)?,
        s::MULTICALL3_AGGREGATE => multicall3(&a, 0, Mc3::Plain, depth)?,
        s::MULTICALL3_TRY_AGGREGATE => multicall3(&a, 1, Mc3::Plain, depth)?,
        s::MULTICALL3_AGGREGATE3 => multicall3(&a, 0, Mc3::WithFlag, depth)?,
        s::MULTICALL3_AGGREGATE3_VALUE => multicall3(&a, 0, Mc3::WithValue, depth)?,
        s::DELAY_SET_TX_COOLDOWN => Call::DelayConfig {
            function: DelayFn::TxCooldown,
            value: a.uint(0)?,
        },
        s::DELAY_SET_TX_EXPIRATION => Call::DelayConfig {
            function: DelayFn::TxExpiration,
            value: a.uint(0)?,
        },
        s::DELAY_TRANSFER_OWNERSHIP => {
            delay_admin(DelayAdminFn::TransferOwnership, Some(a.address(0)?))
        }
        s::DELAY_SET_TARGET => delay_admin(DelayAdminFn::SetTarget, Some(a.address(0)?)),
        s::DELAY_SET_AVATAR => delay_admin(DelayAdminFn::SetAvatar, Some(a.address(0)?)),
        s::DELAY_RENOUNCE_OWNERSHIP => delay_admin(DelayAdminFn::RenounceOwnership, None),
        s::DELAY_SET_TX_NONCE => Call::DelaySetTxNonce { nonce: a.uint(0)? },
        s::MODULE_EXEC_TRANSACTION => Call::ModuleExec {
            to: a.address(0)?,
            value: a.uint(1)?,
            data: a.bytes(2)?.to_vec(),
            operation: u8::try_from(a.small(3, 8)?).ok()?,
        },
        s::SAFE_EXEC_TRANSACTION => Call::SafeExec {
            to: a.address(0)?,
            value: a.uint(1)?,
            data: a.bytes(2)?.to_vec(),
            operation: u8::try_from(a.small(3, 8)?).ok()?,
            safe_tx_gas: a.uint(4)?,
            base_gas: a.uint(5)?,
            gas_price: a.uint(6)?,
            gas_token: a.address(7)?,
            refund_receiver: a.address(8)?,
            signatures: a.bytes(9)?.to_vec(),
        },
        s::SWAP_ROUTER02_EXACT_INPUT_SINGLE => Call::Swap {
            token_in: a.address(0)?,
            token_out: a.address(1)?,
            recipient: a.address(3)?,
            amount_in: a.uint(4)?,
            min_out: a.uint(5)?,
        },
        s::POSITION_MANAGER_COLLECT => Call::CollectFees {
            token_id: a.uint(0)?,
            recipient: a.address(1)?,
        },
        s::PERMIT2_APPROVE => Call::Permit2Approve {
            token: a.address(0)?,
            spender: a.address(1)?,
            amount: a.uint_bits(2, 160)?,
            expiration: a.small(3, 48)?,
        },
        s::PERMIT2_INVALIDATE_NONCES => Call::Permit2InvalidateNonces {
            token: a.address(0)?,
            spender: a.address(1)?,
            new_nonce: a.small(2, 48)?,
        },
        s::PERMIT2_INVALIDATE_UNORDERED => Call::Permit2InvalidateUnorderedNonces {
            word_pos: a.uint(0)?,
            mask: a.uint(1)?,
        },
        s::PERMIT2_PERMIT_SINGLE => Call::Permit2Permit {
            owner: a.address(0)?,
            details: vec![permit2_details(&a.inline(1)?, 0)?],
            spender: a.address(5)?,
            sig_deadline: a.uint(6)?,
        },
        s::PERMIT2_PERMIT_BATCH => {
            let batch = a.tuple(1)?;
            let (body, count) = batch.array(0)?;
            let details = (0..count)
                .map(|i| permit2_details(&body, i.checked_mul(4)?))
                .collect::<Option<Vec<_>>>()?;
            Call::Permit2Permit {
                owner: a.address(0)?,
                details,
                spender: batch.address(1)?,
                sig_deadline: batch.uint(2)?,
            }
        }
        s::PERMIT2_TRANSFER_FROM => Call::Permit2TransferFrom {
            transfers: vec![Permit2Transfer {
                from: a.address(0)?,
                to: a.address(1)?,
                amount: a.uint_bits(2, 160)?,
                token: a.address(3)?,
            }],
        },
        s::PERMIT2_TRANSFER_FROM_BATCH => {
            let (body, count) = a.array(0)?;
            let transfers = (0..count)
                .map(|i| {
                    let at = i.checked_mul(4)?;
                    Some(Permit2Transfer {
                        from: body.address(at)?,
                        to: body.address(at.checked_add(1)?)?,
                        amount: body.uint_bits(at.checked_add(2)?, 160)?,
                        token: body.address(at.checked_add(3)?)?,
                    })
                })
                .collect::<Option<Vec<_>>>()?;
            Call::Permit2TransferFrom { transfers }
        }
        s::SAFE_MULTI_SEND => multi_send(a.bytes(0)?, depth)?,
        s::SAFE_ENABLE_MODULE => {
            admin(SafeAdminFn::EnableModule, vec![Arg::Address(a.address(0)?)])
        }
        s::SAFE_DISABLE_MODULE => admin(
            SafeAdminFn::DisableModule,
            vec![Arg::Address(a.address(0)?), Arg::Address(a.address(1)?)],
        ),
        s::SAFE_SET_GUARD => admin(SafeAdminFn::SetGuard, vec![Arg::Address(a.address(0)?)]),
        s::SAFE_SET_FALLBACK_HANDLER => admin(
            SafeAdminFn::SetFallbackHandler,
            vec![Arg::Address(a.address(0)?)],
        ),
        s::SAFE_CHANGE_THRESHOLD => {
            admin(SafeAdminFn::ChangeThreshold, vec![Arg::Uint(a.uint(0)?)])
        }
        s::SAFE_ADD_OWNER_WITH_THRESHOLD => admin(
            SafeAdminFn::AddOwnerWithThreshold,
            vec![Arg::Address(a.address(0)?), Arg::Uint(a.uint(1)?)],
        ),
        s::SAFE_REMOVE_OWNER => admin(
            SafeAdminFn::RemoveOwner,
            vec![
                Arg::Address(a.address(0)?),
                Arg::Address(a.address(1)?),
                Arg::Uint(a.uint(2)?),
            ],
        ),
        s::SAFE_SWAP_OWNER => admin(
            SafeAdminFn::SwapOwner,
            vec![
                Arg::Address(a.address(0)?),
                Arg::Address(a.address(1)?),
                Arg::Address(a.address(2)?),
            ],
        ),
        _ => return None,
    })
}

fn delay_admin(function: DelayAdminFn, address: Option<Address>) -> Call {
    Call::DelayAdmin { function, address }
}

fn admin(function: SafeAdminFn, args: Vec<Arg>) -> Call {
    Call::SafeAdmin { function, args }
}

fn permit2_details(a: &Args<'_>, at: usize) -> Option<Permit2Details> {
    Some(Permit2Details {
        token: a.address(at)?,
        amount: a.uint_bits(at.checked_add(1)?, 160)?,
        expiration: a.small(at.checked_add(2)?, 48)?,
        nonce: a.small(at.checked_add(3)?, 48)?,
    })
}

/// `multicall(bytes[])` and its deadline / blockhash variants: every call targets the
/// contract that was called.
fn uniswap_multicall(a: &Args<'_>, array_word: usize, depth: usize) -> Option<Call> {
    let (body, count) = a.array(array_word)?;
    let calls = (0..count)
        .map(|i| {
            Some(Nested {
                target: None,
                value: None,
                call: child(body.bytes(i)?, depth),
            })
        })
        .collect::<Option<Vec<_>>>()?;
    Some(Call::Multicall { calls })
}

#[derive(Clone, Copy)]
enum Mc3 {
    /// `(address target, bytes callData)`
    Plain,
    /// `(address target, bool allowFailure, bytes callData)`
    WithFlag,
    /// `(address target, bool allowFailure, uint256 value, bytes callData)`
    WithValue,
}

fn multicall3(a: &Args<'_>, array_word: usize, shape: Mc3, depth: usize) -> Option<Call> {
    let (body, count) = a.array(array_word)?;
    let calls = (0..count)
        .map(|i| {
            let entry = body.tuple(i)?;
            let (data_word, value) = match shape {
                Mc3::Plain => (1, None),
                Mc3::WithFlag => {
                    entry.boolean(1)?;
                    (2, None)
                }
                Mc3::WithValue => {
                    entry.boolean(1)?;
                    (3, Some(entry.uint(2)?))
                }
            };
            Some(Nested {
                target: Some(entry.address(0)?),
                value,
                call: child(entry.bytes(data_word)?, depth),
            })
        })
        .collect::<Option<Vec<_>>>()?;
    Some(Call::Multicall { calls })
}

/// Safe `multiSend` packs `operation (1) | to (20) | value (32) | length (32) | data`.
fn multi_send(mut packed: &[u8], depth: usize) -> Option<Call> {
    let mut txs = Vec::new();
    while !packed.is_empty() {
        let operation = *packed.first()?;
        let to = Address::from_slice(packed.get(1..21)?);
        let value = U256::from_be_slice(packed.get(21..53)?);
        let len = usize::try_from(U256::from_be_slice(packed.get(53..85)?)).ok()?;
        let end = 85usize.checked_add(len)?;
        let data = packed.get(85..end)?;
        txs.push(MultiSendTx {
            operation,
            to,
            value,
            call: child(data, depth),
        });
        packed = packed.get(end..)?;
    }
    Some(Call::MultiSend { txs })
}

/// Adds plain-language items for `call`, executed against `target` when known.
pub fn describe_call(
    ctx: &DecodeContext<'_>,
    call: &Call,
    target: Option<Address>,
    out: &mut Summary,
) {
    describe_inner(ctx, call, target, out, "");
}

fn on_token(target: Option<Address>) -> String {
    target.map_or_else(String::new, |t| format!(" (contract {t})"))
}

fn describe_inner(
    ctx: &DecodeContext<'_>,
    call: &Call,
    target: Option<Address>,
    out: &mut Summary,
    prefix: &str,
) {
    let tok = on_token(target);
    if !prefix.is_empty() {
        hidden_transfer(ctx, call, out, prefix);
    }
    match call {
        Call::Empty => out.info(format!("{prefix}Sends no data")),
        Call::Transfer { to, amount } => {
            out.info(format!("{prefix}Transfers {} to {to}{tok}", amount_or_unlimited(*amount)));
        }
        Call::TransferFrom { from, to, value } => {
            out.info(format!(
                "{prefix}Moves {} (token id if this is an NFT) from {from} to {to}{tok}",
                amount_or_unlimited(*value)
            ));
        }
        Call::Approve { spender, value } => {
            let listed = target.is_some_and(|t| tokens::lookup(ctx.chain_id, t).is_some());
            approval(prefix, "Allows", spender, *value, (&tok, listed), (ctx.chain_id, target), out);
        }
        Call::IncreaseAllowance { spender, added } => {
            approval(prefix, "Raises the allowance of", spender, *added, (&tok, false), (ctx.chain_id, target), out);
        }
        Call::SetApprovalForAll { operator, approved: true } => out.flag(
            Severity::Caution,
            ReasonCode::ApprovalForAll,
            format!("{prefix}Lets {operator} move every NFT or token id you hold in this collection{tok}"),
        ),
        Call::SetApprovalForAll { operator, approved: false } => {
            out.info(format!("{prefix}Revokes the permission of {operator} over your whole collection{tok}"));
        }
        Call::AuthorizeOperator { operator } => out.flag(
            Severity::Caution,
            ReasonCode::ApprovalForAll,
            format!("{prefix}Lets {operator} move every token you hold in this contract{tok}"),
        ),
        Call::RevokeOperator { operator } => {
            out.info(format!("{prefix}Takes away the permission of {operator} to move your tokens{tok}"));
        }
        Call::Erc721SafeTransferFrom { from, to, token_id, data } => out.info(format!(
            "{prefix}Transfers NFT #{token_id} from {from} to {to}{tok}{}",
            if data.is_empty() { String::new() } else { format!(" with {} bytes of data", data.len()) }
        )),
        Call::Erc1155SafeTransferFrom { from, to, id, amount, .. } => out.info(format!(
            "{prefix}Transfers {amount} of token id {id} from {from} to {to}{tok}"
        )),
        Call::Erc1155SafeBatchTransferFrom { from, to, ids, amounts } => {
            out.info(format!("{prefix}Transfers {} token ids from {from} to {to}{tok}", ids.len()));
            for (id, amount) in ids.iter().zip(amounts) {
                out.info(format!("{prefix}  {amount} of token id {id}"));
            }
        }
        Call::Multicall { calls } => {
            out.info(format!("{prefix}Runs {} calls in one transaction{tok}", calls.len()));
            let inner = format!("{prefix}  ");
            for nested in calls {
                if let Some(value) = nested.value.filter(|v| !v.is_zero()) {
                    out.info(format!("{inner}Sends {} with the next call", super::native_amount(ctx.chain_id, value)));
                }
                describe_inner(ctx, &nested.call, nested.target.or(target), out, &inner);
            }
        }
        Call::Permit2Approve { token, spender, amount: value, .. }
            if value.is_zero() && target == Some(super::PERMIT2) =>
        {
            out.info(format!("{prefix}Removes the Permit2 allowance of {spender} for token {token}"));
        }
        Call::Permit2Approve { token, spender, amount: value, expiration } => {
            out.info(format!(
                "{prefix}Lets {spender} spend {} of token {token} through Permit2",
                amount_or_unlimited(*value)
            ));
            unlimited_flag((ctx.chain_id, Some(*token)), *value, out);
            expiry_flag(*expiration, ctx.now, out, prefix);
        }
        Call::Permit2InvalidateNonces { token, spender, .. } => {
            if target == Some(super::PERMIT2) {
                out.info(format!(
                    "{prefix}Cancels every Permit2 signature you gave {spender} for token {token} that has not been used yet"
                ));
            } else {
                out.flag(
                    Severity::Caution,
                    ReasonCode::UnknownCalldata,
                    format!("{prefix}Looks like a Permit2 cancellation of {spender} for token {token}, but it is not sent to Permit2"),
                );
            }
        }
        Call::Permit2InvalidateUnorderedNonces { .. } => {
            if target == Some(super::PERMIT2) {
                out.info(format!(
                    "{prefix}Cancels the single-use Permit2 signatures you gave that carry the listed nonces"
                ));
            } else {
                out.flag(
                    Severity::Caution,
                    ReasonCode::UnknownCalldata,
                    format!("{prefix}Looks like a Permit2 cancellation, but it is not sent to Permit2"),
                );
            }
        }
        Call::Permit2Permit { owner, details, spender, sig_deadline } => {
            let signature = if is_never(*sig_deadline) {
                "signature never expires".to_owned()
            } else {
                format!("signature valid until unix {sig_deadline}")
            };
            out.info(format!("{prefix}Applies a signed Permit2 allowance of {owner} to {spender} ({signature})"));
            for d in details {
                let lasts = if is_never(U256::from(d.expiration)) {
                    "with no expiry".to_owned()
                } else {
                    format!("until unix {}", d.expiration)
                };
                out.info(format!(
                    "{prefix}  {} of token {} {lasts}",
                    amount_or_unlimited(d.amount),
                    d.token
                ));
                unlimited_flag((ctx.chain_id, Some(d.token)), d.amount, out);
                expiry_flag(d.expiration, ctx.now, out, prefix);
            }
        }
        Call::Permit2TransferFrom { transfers } => {
            for t in transfers {
                out.info(format!(
                    "{prefix}Permit2 moves {} of token {} from {} to {}",
                    amount_or_unlimited(t.amount),
                    t.token,
                    t.from,
                    t.to
                ));
            }
        }
        Call::MultiSend { txs } => {
            out.info(format!("{prefix}Runs {} Safe transactions in a batch", txs.len()));
            let inner = format!("{prefix}  ");
            for tx in txs {
                if tx.operation != 0 {
                    out.flag(
                        Severity::Red,
                        ReasonCode::SafeDelegatecall,
                        format!("{inner}Delegate call to {}: that code runs with the Safe's full authority", tx.to),
                    );
                }
                if !tx.value.is_zero() {
                    out.info(format!("{inner}Sends {} to {}", super::native_amount(ctx.chain_id, tx.value), tx.to));
                }
                describe_inner(ctx, &tx.call, Some(tx.to), out, &inner);
            }
        }
        Call::SafeAdmin { function, args } => {
            let rendered: Vec<String> = args
                .iter()
                .map(|a| match a {
                    Arg::Address(addr) => addr.to_string(),
                    Arg::Uint(n) => n.to_string(),
                })
                .collect();
            out.flag(
                Severity::Red,
                ReasonCode::SafeAdminCall,
                format!("{prefix}{}: {}({})", function.plain_effect(), function.name(), rendered.join(", ")),
            );
        }
        Call::DelayConfig { function, value } => out.flag(
            Severity::Red,
            ReasonCode::DelayConfigChange,
            format!(
                "{prefix}Changes the vault's Delay module {} to {value} seconds: {}({value})",
                function.setting(),
                function.name()
            ),
        ),
        Call::DelayAdmin { function, address } => out.flag(
            Severity::Red,
            ReasonCode::DelayConfigChange,
            format!(
                "{prefix}{}: {}({})",
                function.plain_effect(),
                function.name(),
                address.map(|a| a.to_string()).unwrap_or_default()
            ),
        ),
        Call::DelaySetTxNonce { nonce } => out.info(format!(
            "{prefix}Moves the vault's Delay queue to item {nonce}: setTxNonce({nonce})"
        )),
        Call::ModuleExec { to, value, data, operation } => out.info(format!(
            "{prefix}Makes a {} to {to} with {} and {} bytes of data through a module",
            if *operation == 0 { "call" } else { "delegate call" },
            super::native_amount(ctx.chain_id, *value),
            data.len()
        )),
        Call::SafeExec { to, value, data, operation, .. } => out.info(format!(
            "{prefix}Runs a Safe transaction its owners signed: a {} to {to} with {} and {} bytes of data",
            if *operation == 0 { "call" } else { "delegate call" },
            super::native_amount(ctx.chain_id, *value),
            data.len()
        )),
        Call::Swap {
            token_in,
            token_out,
            recipient,
            amount_in,
            min_out,
        } => swap(
            ctx,
            &Swap {
                token_in: *token_in,
                token_out: *token_out,
                recipient: *recipient,
                amount_in: *amount_in,
                min_out: *min_out,
            },
            out,
            prefix,
        ),
        Call::CollectFees {
            token_id,
            recipient,
        } => out.info(format!(
            "{prefix}Collects the fees of liquidity position {token_id}, paid to {recipient}"
        )),
        Call::NonCanonical(inner) => {
            out.flag(
                Severity::Red,
                ReasonCode::NonCanonicalCalldata,
                format!(
                    "{prefix}The call's arguments are encoded in a way modern contracts reject but older ones accept; shown here as an older contract would read them"
                ),
            );
            describe_inner(ctx, inner, target, out, prefix);
        }
        Call::TooDeep => out.flag(
            Severity::Red,
            ReasonCode::NestedTooDeep,
            format!("{prefix}Calls are nested too deeply to show; what they do is hidden"),
        ),
        Call::Unknown { selector, data } => out.flag(
            Severity::Caution,
            ReasonCode::UnknownCalldata,
            format!(
                "{prefix}Calls a function Vigil does not recognise{}{tok}; raw data {}",
                selector.map_or_else(String::new, |s| format!(" (selector 0x{})", alloy_primitives::hex::encode(s))),
                raw_preview(data)
            ),
        ),
    }
}

fn approval(
    prefix: &str,
    verb: &str,
    spender: &Address,
    value: U256,
    (tok, listed): (&str, bool),
    (chain_id, target): (u64, Option<Address>),
    out: &mut Summary,
) {
    if value.is_zero() && listed {
        // A token on the compiled list is an ERC-20, where this can only be a removal.
        out.info(format!("{prefix}Removes the allowance of {spender}{tok}"));
        return;
    }
    if value.is_zero() {
        // The same bytes mean "approve for token 0" on an NFT contract, and the decoder cannot
        // tell which kind of contract it is looking at.
        out.info(format!(
            "{prefix}Sets the approval of {spender} to 0{tok}. On an NFT contract this approves {spender} for token #0"
        ));
        return;
    }
    out.info(format!(
        "{prefix}{verb} {spender} to spend {}{tok}",
        amount_or_unlimited(value)
    ));
    unlimited_flag((chain_id, target), value, out);
}

/// A grant on a call whose target is unknown is judged as for an unlisted token, at 2^96. That is
/// the highest line any token has, so a listed token's lower line may flag a grant this misses.
fn unlimited_flag((chain_id, token): (u64, Option<Address>), value: U256, out: &mut Summary) {
    if is_broad_grant(chain_id, token.unwrap_or(Address::ZERO), value) {
        out.flag(
            Severity::Caution,
            ReasonCode::UnlimitedApproval,
            broad_grant_warning(value),
        );
    }
}

fn expiry_flag(expiration: u64, now: u64, out: &mut Summary, prefix: &str) {
    if is_far_future(U256::from(expiration), now) {
        out.flag(
            Severity::Caution,
            ReasonCode::FarExpiry,
            format!("{prefix}The allowance lasts more than 30 days"),
        );
    }
}

struct Swap {
    token_in: Address,
    token_out: Address,
    recipient: Address,
    amount_in: U256,
    min_out: U256,
}

/// SwapRouter02 reads this recipient as "whoever called me".
pub(crate) const ROUTER_MSG_SENDER: Address = Address::with_last_byte(1);

fn swap(ctx: &DecodeContext<'_>, swap: &Swap, out: &mut Summary, prefix: &str) {
    out.info(format!(
        "{prefix}Swaps {} base units of {} for at least {} base units of {}, sent to {}",
        swap.amount_in, swap.token_in, swap.min_out, swap.token_out, swap.recipient
    ));
    if swap.min_out.is_zero() {
        out.flag(
            Severity::Caution,
            ReasonCode::NoSlippageProtection,
            format!("{prefix}The swap accepts any amount in return, so it can be sandwiched down to nothing"),
        );
    }
    if swap.recipient != ctx.signer && swap.recipient != ROUTER_MSG_SENDER {
        out.flag(
            Severity::Caution,
            ReasonCode::RecipientNotSender,
            format!(
                "{prefix}The swapped tokens go to {}, not to you",
                swap.recipient
            ),
        );
    }
}

/// A step inside a multicall that moves the signer's asset to someone else. On its own such
/// a transfer is plainly shown; buried among other calls it is easy to miss.
fn hidden_transfer(ctx: &DecodeContext<'_>, call: &Call, out: &mut Summary, prefix: &str) {
    let leaves = |from: &Address, to: &Address| *from == ctx.signer && *to != ctx.signer;
    let recipient = match call {
        Call::TransferFrom { from, to, .. }
        | Call::Erc721SafeTransferFrom { from, to, .. }
        | Call::Erc1155SafeTransferFrom { from, to, .. }
        | Call::Erc1155SafeBatchTransferFrom { from, to, .. }
            if leaves(from, to) =>
        {
            Some(*to)
        }
        Call::CollectFees { recipient, .. } if *recipient != ctx.signer => Some(*recipient),
        Call::Permit2TransferFrom { transfers } => transfers
            .iter()
            .find(|t| leaves(&t.from, &t.to))
            .map(|t| t.to),
        _ => None,
    };
    if let Some(to) = recipient {
        out.flag(
            Severity::Red,
            ReasonCode::HiddenTransfer,
            format!("{prefix}This step sends your assets to {to}, inside a batch of other calls"),
        );
    }
}

/// Coin a batch entry forwards, listed with its recipient so the app asks about that address.
fn coin_entry(depth: u8, dest: Address, value: U256) -> DecodedCall {
    DecodedCall {
        depth,
        to: Some(dest),
        selector: [0; 4],
        name: Some("sendCoin"),
        args: vec![
            TypedField {
                path: "to".to_owned(),
                value: dest.to_string(),
            },
            TypedField {
                path: "value".to_owned(),
                value: value.to_string(),
            },
        ],
    }
}

/// The calls the sheet lists: the outer one and everything a multicall wraps, to depth three.
/// Calls the decoder reads but does not list (Safe administration) are covered by the
/// summary lines instead.
pub(super) fn list_calls(call: &Call, to: Option<Address>, depth: u8, out: &mut Vec<DecodedCall>) {
    const MAX_LISTED_DEPTH: u8 = 3;
    const MAX_LISTED_CALLS: usize = 64;
    if depth > MAX_LISTED_DEPTH || out.len() >= MAX_LISTED_CALLS {
        return;
    }
    let field = |path: &str, value: String| TypedField {
        path: path.to_owned(),
        value,
    };
    let entry =
        |selector: [u8; 4], name: Option<&'static str>, args: Vec<TypedField>| DecodedCall {
            depth,
            to,
            selector,
            name,
            args,
        };
    use selectors as s;
    let listed = match call {
        Call::Transfer { to: dest, amount } => Some(entry(
            s::TRANSFER,
            Some("transfer"),
            vec![
                field("to", dest.to_string()),
                field("amount", amount.to_string()),
            ],
        )),
        Call::TransferFrom {
            from,
            to: dest,
            value,
        } => Some(entry(
            s::TRANSFER_FROM,
            Some("transferFrom"),
            vec![
                field("from", from.to_string()),
                field("to", dest.to_string()),
                field("value", value.to_string()),
            ],
        )),
        Call::Approve { spender, value } => Some(entry(
            s::APPROVE,
            Some("approve"),
            vec![
                field("spender", spender.to_string()),
                field("value", value.to_string()),
            ],
        )),
        Call::IncreaseAllowance { spender, added } => Some(entry(
            s::INCREASE_ALLOWANCE,
            Some("increaseAllowance"),
            vec![
                field("spender", spender.to_string()),
                field("added", added.to_string()),
            ],
        )),
        Call::SetApprovalForAll { operator, approved } => Some(entry(
            s::SET_APPROVAL_FOR_ALL,
            Some("setApprovalForAll"),
            vec![
                field("operator", operator.to_string()),
                field("approved", approved.to_string()),
            ],
        )),
        Call::AuthorizeOperator { operator } => Some(entry(
            s::AUTHORIZE_OPERATOR,
            Some("authorizeOperator"),
            vec![field("operator", operator.to_string())],
        )),
        Call::RevokeOperator { operator } => Some(entry(
            s::REVOKE_OPERATOR,
            Some("revokeOperator"),
            vec![field("operator", operator.to_string())],
        )),
        Call::Permit2Approve {
            token,
            spender,
            amount,
            expiration,
        } => Some(entry(
            s::PERMIT2_APPROVE,
            Some("approve"),
            vec![
                field("token", token.to_string()),
                field("spender", spender.to_string()),
                field("amount", amount.to_string()),
                field("expiration", expiration.to_string()),
            ],
        )),
        // Listed so the app asks about the spender it names, which the core requires a verdict
        // for whether or not the call is listed.
        Call::Permit2Permit {
            owner,
            details,
            spender,
            ..
        } => Some(entry(
            if details.len() == 1 {
                s::PERMIT2_PERMIT_SINGLE
            } else {
                s::PERMIT2_PERMIT_BATCH
            },
            Some("permit"),
            vec![
                field("owner", owner.to_string()),
                field("spender", spender.to_string()),
            ],
        )),
        Call::NonCanonical(inner) => {
            list_calls(inner, to, depth, out);
            None
        }
        Call::Erc721SafeTransferFrom {
            from,
            to: dest,
            token_id,
            ..
        } => Some(entry(
            s::ERC721_SAFE_TRANSFER_FROM,
            Some("safeTransferFrom"),
            vec![
                field("from", from.to_string()),
                field("to", dest.to_string()),
                field("token_id", token_id.to_string()),
            ],
        )),
        Call::Erc1155SafeTransferFrom {
            from,
            to: dest,
            id,
            amount,
            ..
        } => Some(entry(
            s::ERC1155_SAFE_TRANSFER_FROM,
            Some("safeTransferFrom"),
            vec![
                field("from", from.to_string()),
                field("to", dest.to_string()),
                field("id", id.to_string()),
                field("amount", amount.to_string()),
            ],
        )),
        Call::Erc1155SafeBatchTransferFrom {
            from,
            to: dest,
            ids,
            ..
        } => Some(entry(
            s::ERC1155_SAFE_BATCH_TRANSFER_FROM,
            Some("safeBatchTransferFrom"),
            vec![
                field("from", from.to_string()),
                field("to", dest.to_string()),
                field("count", ids.len().to_string()),
            ],
        )),
        Call::Permit2TransferFrom { transfers } => {
            for t in transfers {
                let name = Some("transferFrom");
                out.push(entry(
                    s::PERMIT2_TRANSFER_FROM,
                    name,
                    vec![
                        field("from", t.from.to_string()),
                        field("to", t.to.to_string()),
                        field("token", t.token.to_string()),
                        field("amount", t.amount.to_string()),
                    ],
                ));
            }
            None
        }
        Call::Swap {
            token_in,
            token_out,
            recipient,
            ..
        } => Some(entry(
            s::SWAP_ROUTER02_EXACT_INPUT_SINGLE,
            Some("exactInputSingle"),
            vec![
                field("token_in", token_in.to_string()),
                field("token_out", token_out.to_string()),
                field("recipient", recipient.to_string()),
            ],
        )),
        Call::CollectFees {
            token_id,
            recipient,
        } => Some(entry(
            s::POSITION_MANAGER_COLLECT,
            Some("collect"),
            vec![
                field("token_id", token_id.to_string()),
                field("recipient", recipient.to_string()),
            ],
        )),
        Call::Multicall { calls } => {
            out.push(entry([0; 4], Some("multicall"), Vec::new()));
            for nested in calls {
                let target = nested.target.or(to);
                if let (Some(dest), Some(value)) = (target, nested.value.filter(|v| !v.is_zero())) {
                    out.push(coin_entry(depth + 1, dest, value));
                }
                list_calls(&nested.call, target, depth + 1, out);
            }
            None
        }
        Call::MultiSend { txs } => {
            out.push(entry(s::SAFE_MULTI_SEND, Some("multiSend"), Vec::new()));
            for tx in txs {
                if !tx.value.is_zero() {
                    out.push(coin_entry(depth + 1, tx.to, tx.value));
                }
                list_calls(&tx.call, Some(tx.to), depth + 1, out);
            }
            None
        }
        Call::Unknown {
            selector: Some(selector),
            ..
        } => Some(entry(*selector, None, Vec::new())),
        _ => None,
    };
    if let Some(listed) = listed {
        out.push(listed);
    }
}

/// Every call that does something itself, found by looking through non-canonical markers,
/// multicalls and Safe batches.
pub(crate) fn leaf_calls(call: &Call) -> Vec<&Call> {
    let mut out = Vec::new();
    collect_leaves(call, &mut out);
    out
}

fn collect_leaves<'a>(call: &'a Call, out: &mut Vec<&'a Call>) {
    match call {
        Call::NonCanonical(inner) => collect_leaves(inner, out),
        Call::Multicall { calls } => {
            for nested in calls {
                collect_leaves(&nested.call, out);
            }
        }
        Call::MultiSend { txs } => {
            for tx in txs {
                collect_leaves(&tx.call, out);
            }
        }
        leaf => out.push(leaf),
    }
}

/// Where a batch sends coin: the target of every nested entry that carries a value, however
/// deep. An entry with no target of its own goes to the contract the batch was sent to.
pub(crate) fn value_recipients(call: &Call, to: Option<Address>) -> Vec<Address> {
    let mut out = Vec::new();
    collect_value_recipients(call, to, &mut out);
    out
}

fn collect_value_recipients(call: &Call, inherited: Option<Address>, out: &mut Vec<Address>) {
    match call {
        Call::NonCanonical(inner) => collect_value_recipients(inner, inherited, out),
        Call::Multicall { calls } => {
            for nested in calls {
                let target = nested.target.or(inherited);
                if let Some(to) = target
                    && nested.value.is_some_and(|v| !v.is_zero())
                {
                    out.push(to);
                }
                collect_value_recipients(&nested.call, target, out);
            }
        }
        Call::MultiSend { txs } => {
            for tx in txs {
                if !tx.value.is_zero() {
                    out.push(tx.to);
                }
                collect_value_recipients(&tx.call, Some(tx.to), out);
            }
        }
        _ => {}
    }
}

/// Spenders a call gives a new permission to. `approve(spender, 0)` counts too: on an NFT
/// contract it approves the spender for token 0. The policy drops it again for a listed token.
pub(super) fn spenders_of(call: &Call, out: &mut Vec<Address>) {
    match call {
        Call::Approve { spender, .. } if !spender.is_zero() => {
            out.push(*spender);
        }
        Call::IncreaseAllowance { spender, .. } | Call::Permit2Permit { spender, .. } => {
            out.push(*spender);
        }
        Call::SetApprovalForAll {
            operator,
            approved: true,
        } => out.push(*operator),
        Call::AuthorizeOperator { operator } => out.push(*operator),
        Call::Permit2Approve {
            spender, amount, ..
        } if !amount.is_zero() => out.push(*spender),
        Call::NonCanonical(inner) => spenders_of(inner, out),
        Call::Multicall { calls } => {
            for nested in calls {
                spenders_of(&nested.call, out);
            }
        }
        Call::MultiSend { txs } => {
            for tx in txs {
                spenders_of(&tx.call, out);
            }
        }
        _ => {}
    }
}
