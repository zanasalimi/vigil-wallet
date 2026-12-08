use alloy_primitives::{Address, U256};

use super::MAX_CALL_DEPTH;
use super::abi::Args;
use super::summary::{ReasonCode, Severity, Summary};
use super::text::{amount_or_unlimited, is_far_future, is_unlimited, raw_preview};

/// Function selectors recognised by the decoder. A test recomputes each one from its
/// signature so a typo cannot ship.
pub mod selectors {
    pub const TRANSFER: [u8; 4] = [0xa9, 0x05, 0x9c, 0xbb];
    pub const TRANSFER_FROM: [u8; 4] = [0x23, 0xb8, 0x72, 0xdd];
    pub const APPROVE: [u8; 4] = [0x09, 0x5e, 0xa7, 0xb3];
    pub const INCREASE_ALLOWANCE: [u8; 4] = [0x39, 0x50, 0x93, 0x51];
    pub const SET_APPROVAL_FOR_ALL: [u8; 4] = [0xa2, 0x2c, 0xb4, 0x65];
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
    decode_known(selector, Args::new(body), depth).unwrap_or_else(|| unknown(data))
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
        s::PERMIT2_APPROVE => Call::Permit2Approve {
            token: a.address(0)?,
            spender: a.address(1)?,
            amount: a.uint_bits(2, 160)?,
            expiration: a.small(3, 48)?,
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
pub fn describe_call(call: &Call, target: Option<Address>, out: &mut Summary) {
    describe_inner(call, target, out, "");
}

fn on_token(target: Option<Address>) -> String {
    target.map_or_else(String::new, |t| format!(" (contract {t})"))
}

fn describe_inner(call: &Call, target: Option<Address>, out: &mut Summary, prefix: &str) {
    let tok = on_token(target);
    match call {
        Call::Empty => out.info(format!("{prefix}Sends no data")),
        Call::Transfer { to, amount } => {
            out.info(format!("{prefix}Transfers {} to {to}{tok}", amount_or_unlimited(*amount, 256)));
        }
        Call::TransferFrom { from, to, value } => {
            out.info(format!(
                "{prefix}Moves {} (token id if this is an NFT) from {from} to {to}{tok}",
                amount_or_unlimited(*value, 256)
            ));
        }
        Call::Approve { spender, value } => approval(prefix, "Allows", spender, *value, &tok, out),
        Call::IncreaseAllowance { spender, added } => {
            approval(prefix, "Raises the allowance of", spender, *added, &tok, out);
        }
        Call::SetApprovalForAll { operator, approved: true } => out.flag(
            Severity::Caution,
            ReasonCode::ApprovalForAll,
            format!("{prefix}Lets {operator} move every NFT or token id you hold in this collection{tok}"),
        ),
        Call::SetApprovalForAll { operator, approved: false } => {
            out.info(format!("{prefix}Revokes the permission of {operator} over your whole collection{tok}"));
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
                    out.info(format!("{inner}Sends {value} wei with the next call"));
                }
                describe_inner(&nested.call, nested.target.or(target), out, &inner);
            }
        }
        Call::Permit2Approve { token, spender, amount: value, expiration } => {
            out.info(format!(
                "{prefix}Lets {spender} spend {} of token {token} through Permit2",
                amount_or_unlimited(*value, 160)
            ));
            unlimited_flag(*value, 160, out);
            expiry_flag(*expiration, out, prefix);
        }
        Call::Permit2Permit { owner, details, spender, sig_deadline } => {
            out.info(format!("{prefix}Applies a signed Permit2 allowance of {owner} to {spender} (signature valid until unix {sig_deadline})"));
            for d in details {
                out.info(format!(
                    "{prefix}  {} of token {} until unix {}",
                    amount_or_unlimited(d.amount, 160),
                    d.token,
                    d.expiration
                ));
                unlimited_flag(d.amount, 160, out);
                expiry_flag(d.expiration, out, prefix);
            }
        }
        Call::Permit2TransferFrom { transfers } => {
            for t in transfers {
                out.info(format!(
                    "{prefix}Permit2 moves {} of token {} from {} to {}",
                    amount_or_unlimited(t.amount, 160),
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
                    out.info(format!("{inner}Sends {} wei to {}", tx.value, tx.to));
                }
                describe_inner(&tx.call, Some(tx.to), out, &inner);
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
    tok: &str,
    out: &mut Summary,
) {
    if value.is_zero() {
        out.info(format!("{prefix}Removes the allowance of {spender}{tok}"));
        return;
    }
    out.info(format!(
        "{prefix}{verb} {spender} to spend {}{tok}",
        amount_or_unlimited(value, 256)
    ));
    unlimited_flag(value, 256, out);
}

fn unlimited_flag(value: U256, bits: usize, out: &mut Summary) {
    if is_unlimited(value, bits) {
        out.flag(
            Severity::Caution,
            ReasonCode::UnlimitedApproval,
            "The amount is effectively unlimited",
        );
    }
}

fn expiry_flag(expiration: u64, out: &mut Summary, prefix: &str) {
    if is_far_future(U256::from(expiration)) {
        out.flag(
            Severity::Caution,
            ReasonCode::FarExpiry,
            format!("{prefix}The allowance never expires"),
        );
    }
}
