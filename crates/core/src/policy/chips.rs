//! The options the signing sheet offers for "What were you trying to do?". The wording is
//! written here from the request's own bytes, so a dapp cannot choose the question, the answer
//! or what the answer is called: one option says what the request does, the others are
//! pretexts a scam would use, and an honest "not sure".

use alloy_primitives::{Address, U256, keccak256};

use super::chain;
use super::evaluate::sent_replacement;
use super::format;
use super::types::{
    Asset, Intent, OperatorGrant, Pretext, SignError, SignRequest, VaultRef, VaultRole,
};
use crate::decode::{self, Call, DecodeContext, decode_calldata, transaction_fields};
use crate::grants::is_broad_grant;
use crate::reason::ReasonCode;
use crate::tokens;

const NATIVE_DECIMALS: u8 = 18;

const ID_DERIVED: &str = "derived";
const ID_NOT_SURE: &str = "not_sure";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChipKind {
    Derived,
    Decoy,
    NotSure,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IntentChip {
    /// Stable per request; the app hands it back to pick the option and never reads it.
    pub id: String,
    pub label: String,
    pub kind: ChipKind,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IntentOptions {
    /// The derived option, the two decoys and "Not sure" last, the first three in random order
    /// so the honest one never sits in a fixed place.
    pub chips: Vec<IntentChip>,
    /// A sentence saying what the request does, for the lines under a decoy or "Not sure".
    pub does: String,
    /// The same, short, for the sheet's "What it does" row.
    pub row: String,
}

/// What a request does, as far as its own bytes say.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Basis {
    Send {
        asset: Asset,
        recipient: Address,
        amount: U256,
    },
    Swap {
        sell: Asset,
        sell_amount: U256,
        buy: Asset,
        buy_min: U256,
    },
    Approve {
        token: Address,
        spender: Address,
        amount: U256,
    },
    OperatorGrant {
        token: Address,
        operator: Address,
    },
    /// A request the core can describe but not compare: nothing in a simulation would show
    /// the user's pick to be wrong, so the pick is only ever acknowledged. `signs_in` is set
    /// for a signature that grants and moves nothing, which may honestly be a sign-in.
    Other {
        signs_in: bool,
    },
}

pub(crate) struct Derived {
    pub basis: Basis,
    label: String,
    does: String,
    row: String,
}

/// Reads the request the way the policy does. A plain send, swap, approval, permit or operator
/// grant gets its own option; any other transaction or signature gets "Something else" with
/// what it is. A call to a vault this install holds is described by what it does to that vault,
/// which only `vaults`, the core's own sealed list, can vouch for. Vault requests the core
/// builds itself get none.
pub(crate) fn derive(
    request: &SignRequest,
    from: Address,
    now: u64,
    vaults: &[VaultRef],
) -> Option<Derived> {
    derive_exact(request, from, now, vaults).or_else(|| something_else(request, from, now))
}

fn derive_exact(
    request: &SignRequest,
    from: Address,
    now: u64,
    vaults: &[VaultRef],
) -> Option<Derived> {
    match request {
        SignRequest::Transaction { chain_id, tx, .. } => {
            derive_vault_call(*chain_id, tx, from, vaults)
                .or_else(|| derive_transaction(*chain_id, tx))
        }
        SignRequest::TypedData { chain_id, json, .. } => derive_permit(*chain_id, json, from, now),
        _ => None,
    }
}

/// What a call to a vault of this install does, read from the exact bytes: queueing a withdrawal
/// or other call in the owner's Delay, releasing or clearing the queue, and the guardian's
/// cancel, and sending a signed guardian replacement to the Safe. Anything else, or a vault the list does not hold for this account, is `None`.
fn derive_vault_call(
    chain_id: u64,
    tx: &[u8],
    from: Address,
    vaults: &[VaultRef],
) -> Option<Derived> {
    let fields = transaction_fields(tx).ok()?;
    let to = fields.to?;
    if !fields.value.is_zero() || fields.has_authorizations {
        return None;
    }
    let vault = vaults
        .iter()
        .find(|v| v.chain_id == chain_id && [v.safe, v.delay, v.canceller].contains(&to))?;
    match vault.role {
        VaultRole::Guardian
            if vault.canceller == to && vault.guardian == from && is_cancel(&fields.data) =>
        {
            let waiting = fields.data.get(4..).map(U256::from_be_slice)?;
            Some(vault_act(
                format!("Stop the waiting withdrawals from the vault, up to number {waiting}"),
                "stops the vault's waiting withdrawals".to_owned(),
                "Stop waiting withdrawals".to_owned(),
            ))
        }
        VaultRole::Owner if vault.safe == to && vault.owner == from => {
            // In full: whoever holds this address can stop the vault's withdrawals, and a
            // shortened one can be imitated.
            let guardian = sent_replacement(vault, &fields.data)?.guardian;
            Some(vault_act(
                "Replace your vault's guardian".to_owned(),
                format!("replaces your vault's guardian with {guardian}"),
                format!("New guardian {guardian}"),
            ))
        }
        VaultRole::Owner if vault.delay == to && vault.owner == from => {
            match decode_calldata(&fields.data) {
                Call::ModuleExec {
                    to: item_to,
                    value,
                    data,
                    operation: 0,
                } if ![vault.safe, vault.delay].contains(&item_to) => {
                    queued_item(chain_id, from, item_to, value, &data)
                }
                _ if has_selector(&fields.data, "skipExpired()") && fields.data.len() == 4 => {
                    Some(vault_act(
                        "Clear the expired withdrawals from your vault".to_owned(),
                        "clears the expired withdrawals from your vault".to_owned(),
                        "Clear expired withdrawals".to_owned(),
                    ))
                }
                _ if has_selector(&fields.data, "executeNextTx(address,uint256,bytes,uint8)") => {
                    Some(vault_act(
                        "Release the next waiting withdrawal from your vault".to_owned(),
                        "releases the next waiting withdrawal from your vault".to_owned(),
                        "Release the waiting withdrawal".to_owned(),
                    ))
                }
                _ => None,
            }
        }
        _ => None,
    }
}

/// The item an owner queues in the Delay: a plain coin or token transfer is a withdrawal; any
/// other call is named for what it calls. The destination is always said unless it is the
/// signer, because where the money lands is what the owner has to check.
fn queued_item(
    chain_id: u64,
    from: Address,
    item_to: Address,
    value: U256,
    data: &[u8],
) -> Option<Derived> {
    let (amount, recipient) = if data.is_empty() {
        if value.is_zero() {
            return None;
        }
        let symbol = chain::lookup(chain_id)?.native_symbol;
        (format::units(value, NATIVE_DECIMALS, symbol)?, item_to)
    } else if let (true, Call::Transfer { to, amount }) = (value.is_zero(), decode_calldata(data)) {
        (token_amount(chain_id, item_to, amount), to)
    } else {
        let who = party(chain_id, item_to);
        return Some(vault_act(
            format!("Queue a call to {who} from your vault"),
            format!("queues a call to {who} from your vault"),
            format!("Queue a call to {who}"),
        ));
    };
    let tail = if recipient == from {
        String::new()
    } else {
        format!(" to {}", party(chain_id, recipient))
    };
    Some(vault_act(
        format!("Withdraw {amount} from your vault{tail}"),
        format!("withdraws {amount} from your vault{tail}"),
        format!("{amount}{tail}"),
    ))
}

fn vault_act(label: String, does: String, row: String) -> Derived {
    Derived {
        label,
        does: format!("It {does}."),
        row,
        basis: Basis::Other { signs_in: false },
    }
}

fn has_selector(data: &[u8], signature: &str) -> bool {
    data.get(..4) == keccak256(signature).get(..4)
}

/// Exactly `cancel(uint256)`: the selector and one word.
fn is_cancel(data: &[u8]) -> bool {
    data.len() == 4 + 32 && has_selector(data, "cancel(uint256)")
}

fn derive_transaction(chain_id: u64, tx: &[u8]) -> Option<Derived> {
    let fields = transaction_fields(tx).ok()?;
    let to = fields.to?;
    let symbol = chain::lookup(chain_id)?.native_symbol;
    let call = decode_calldata(&fields.data);
    if matches!(call, Call::Empty) {
        if fields.value.is_zero() {
            return None;
        }
        let amount = format::units(fields.value, NATIVE_DECIMALS, symbol)?;
        return Some(send(
            chain_id,
            amount,
            to,
            Basis::Send {
                asset: Asset::Native,
                recipient: to,
                amount: fields.value,
            },
        ));
    }
    // A delegation rides along with whatever call this is, so the call alone does not say what
    // signing does; it falls through to "Something else".
    if !fields.value.is_zero() || fields.has_authorizations {
        return None;
    }
    // The revoke shapes match only their exact length, as the policy reads them: extra calldata
    // is something a contract could read.
    let len = fields.data.len();
    match call {
        Call::Transfer {
            to: recipient,
            amount,
        } => Some(send(
            chain_id,
            token_amount(chain_id, to, amount),
            recipient,
            Basis::Send {
                asset: Asset::Erc20 { token: to },
                recipient,
                amount,
            },
        )),
        Call::Approve { spender, value }
            if !spender.is_zero() && value.is_zero() && len == 4 + 64 =>
        {
            let mut derived = spend(chain_id, to, spender, value);
            let (who, token) = (party(chain_id, spender), token_name(chain_id, to));
            derived.label = format!("Remove the allowance of {who} for {token}");
            derived.does = format!("It removes what {who} may spend of your {token}.");
            derived.row = "Nothing, the allowance ends".to_owned();
            Some(derived)
        }
        Call::Approve { spender, value } if !spender.is_zero() => {
            Some(spend(chain_id, to, spender, value))
        }
        // Only the real Permit2 keeps these allowances; the same call to any other contract is
        // described as a call to that contract.
        Call::Permit2Approve {
            token,
            spender,
            amount,
            expiration: 0,
        } if to == crate::decode::PERMIT2 && amount.is_zero() && len == 4 + 128 => {
            let (who, token) = (party(chain_id, spender), token_name(chain_id, token));
            Some(Derived {
                label: format!("Remove the Permit2 allowance of {who} for {token}"),
                does: format!("It removes what {who} may spend of your {token} through Permit2."),
                row: "Nothing, the allowance ends".to_owned(),
                basis: Basis::Other { signs_in: false },
            })
        }
        Call::Permit2InvalidateNonces { token, spender, .. }
            if to == crate::decode::PERMIT2 && len == 4 + 96 =>
        {
            let (who, token) = (party(chain_id, spender), token_name(chain_id, token));
            Some(Derived {
                label: format!("Cancel the permits you signed for {who} on {token}"),
                does: format!(
                    "It ends the Permit2 permits for {token} you signed for {who} and have not been used."
                ),
                row: "Nothing, signed permits stop working".to_owned(),
                basis: Basis::Other { signs_in: false },
            })
        }
        Call::SetApprovalForAll {
            operator,
            approved: true,
        } if !operator.is_zero() => {
            let (who, whose) = (party(chain_id, operator), party(chain_id, to));
            Some(Derived {
                label: format!("Let {who} move every item you hold in {whose}"),
                does: format!("It lets {who} move every item you hold in {whose}, now and later."),
                row: format!("Every item in {whose}, until you revoke it"),
                basis: Basis::OperatorGrant {
                    token: to,
                    operator,
                },
            })
        }
        Call::Swap {
            token_in,
            token_out,
            amount_in,
            min_out,
            ..
        } => {
            let put_in = token_amount(chain_id, token_in, amount_in);
            let out = token_name(chain_id, token_out);
            // The least the router will accept is the only figure in the bytes; with none
            // set, no amount is promised.
            let (does_out, row_out) = if min_out.is_zero() {
                (out.clone(), out.clone())
            } else {
                let about = token_amount(chain_id, token_out, min_out);
                (format!("about {about}"), format!("about {about}"))
            };
            Some(Derived {
                label: format!("Swap {put_in} for {out}"),
                does: format!("It swaps {put_in} for {does_out}."),
                row: format!("{put_in} for {row_out}"),
                basis: Basis::Swap {
                    sell: Asset::Erc20 { token: token_in },
                    sell_amount: amount_in,
                    buy: Asset::Erc20 { token: token_out },
                    buy_min: min_out,
                },
            })
        }
        _ => None,
    }
}

/// What a request is when it is none of the plain kinds, in the core's words. A single
/// description per kind: the sheet below it carries the detail.
fn something_else(request: &SignRequest, from: Address, now: u64) -> Option<Derived> {
    let (act, does) = match request {
        SignRequest::PersonalMessage { .. } => {
            return Some(other("sign a message", "signs a message".to_owned(), true));
        }
        SignRequest::TypedData { chain_id, json, .. } => {
            let typed = decode::decode_typed_data(&DecodeContext::new(*chain_id, now, from), json)
                .ok()?
                .typed_data?;
            if typed.order.is_some() {
                ("sign a marketplace order", "signs a marketplace order")
            } else if typed.grants.len() > 1 {
                (
                    "approve several tokens at once",
                    "approves several tokens at once",
                )
            } else if typed.grants.is_empty() {
                return Some(other(
                    "sign typed data",
                    "signs typed data".to_owned(),
                    true,
                ));
            } else {
                ("approve a token", "approves a token")
            }
        }
        SignRequest::Transaction { chain_id, tx, .. } => {
            let fields = transaction_fields(tx).ok()?;
            let Some(to) = fields.to else {
                return Some(other(
                    "deploy a contract",
                    "deploys a contract".to_owned(),
                    false,
                ));
            };
            if matches!(decode_calldata(&fields.data), Call::Multicall { .. }) {
                return Some(other(
                    "run several calls in one transaction",
                    "runs several calls in one transaction".to_owned(),
                    false,
                ));
            }
            let who = party(*chain_id, to);
            return Some(other(&format!("call {who}"), format!("calls {who}"), false));
        }
        SignRequest::SafeTx { .. } | SignRequest::VaultCreate { .. } => return None,
    };
    Some(other(act, does.to_owned(), false))
}

fn other(act: &str, does: String, signs_in: bool) -> Derived {
    let mut row = act.to_owned();
    if let Some(first) = row.get_mut(..1) {
        first.make_ascii_uppercase();
    }
    Derived {
        label: format!("Something else: {act}"),
        does: format!("It {does}."),
        row,
        basis: Basis::Other { signs_in },
    }
}

fn derive_permit(chain_id: u64, json: &[u8], from: Address, now: u64) -> Option<Derived> {
    let summary = decode::decode_typed_data(&DecodeContext::new(chain_id, now, from), json).ok()?;
    let typed = summary.typed_data?;
    let [grant] = typed.grants.as_slice() else {
        return None;
    };
    if typed.order.is_some() || grant.spender.is_zero() {
        return None;
    }
    Some(spend(chain_id, grant.token, grant.spender, grant.amount))
}

/// A spender or contract is named only by the core's own registry; anything else is its
/// shortened checksummed address. A name from a dapp's metadata never gets here.
pub(crate) fn party(chain_id: u64, address: Address) -> String {
    decode::contract_name(chain_id, address).map_or_else(|| short(address), str::to_owned)
}

pub(crate) fn short(address: Address) -> String {
    let full = address.to_checksum(None);
    match (full.get(..6), full.get(full.len().saturating_sub(4)..)) {
        (Some(head), Some(tail)) => format!("{head}\u{2026}{tail}"),
        _ => full,
    }
}

fn token_name(chain_id: u64, token: Address) -> String {
    tokens::lookup(chain_id, token)
        .map_or_else(|| format!("token {}", short(token)), |t| t.symbol.clone())
}

fn token_amount(chain_id: u64, token: Address, amount: U256) -> String {
    tokens::lookup(chain_id, token)
        .and_then(|t| format::units(amount, t.decimals, &t.symbol))
        .unwrap_or_else(|| format!("{amount} base units of token {}", short(token)))
}

/// "Let Uniswap use 100 USDC", or "Let Uniswap use all your USDC" for a grant of the whole
/// balance and more.
fn spend(chain_id: u64, token: Address, spender: Address, amount: U256) -> Derived {
    let who = party(chain_id, spender);
    let basis = Basis::Approve {
        token,
        spender,
        amount,
    };
    if is_broad_grant(chain_id, token, amount) {
        let all = format!("all your {}", token_name(chain_id, token));
        return Derived {
            label: format!("Let {who} use {all}"),
            does: format!("It lets {who} spend {all}, now and later."),
            row: format!(
                "All your {}, until you revoke it",
                token_name(chain_id, token)
            ),
            basis,
        };
    }
    let up_to = token_amount(chain_id, token, amount);
    Derived {
        label: format!("Let {who} use {up_to}"),
        does: format!("It lets {who} spend up to {up_to}."),
        row: format!("Up to {up_to}"),
        basis,
    }
}

fn send(chain_id: u64, amount: String, recipient: Address, basis: Basis) -> Derived {
    let who = party(chain_id, recipient);
    Derived {
        label: format!("Send {amount} to {who}"),
        does: format!("It sends {amount} to {who}."),
        row: format!("{amount} to {who}"),
        basis,
    }
}

/// The pretexts a scam leans on: the airdrop that needs "just one signature", and the sign-in
/// that asks the same.
const DECOYS: [(Pretext, &str, &str); 2] = [
    (Pretext::Claim, "decoy_claim", "Claim an airdrop"),
    (Pretext::SignIn, "decoy_sign_in", "Sign in or verify wallet"),
];

/// The same for a transaction. A genuine airdrop claim is a transaction, so offering "Claim an
/// airdrop" as the wrong answer would block the honest one; this pretext is never a transaction.
const TRANSACTION_DECOYS: [(Pretext, &str, &str); 2] = [
    (
        Pretext::Validate,
        "decoy_validate",
        "Validate or sync your wallet",
    ),
    (Pretext::SignIn, "decoy_sign_in", "Sign in or verify wallet"),
];

/// The same for a signature that grants and moves nothing. A message may really be a sign-in,
/// so offering that as a wrong answer would block the honest one; sending money is never right.
const SIGNATURE_DECOYS: [(Pretext, &str, &str); 2] = [
    (Pretext::Claim, "decoy_claim", "Claim an airdrop"),
    (Pretext::Send, "decoy_send", "Send money to someone"),
];

fn decoys_for(
    request: &SignRequest,
    basis: &Basis,
) -> &'static [(Pretext, &'static str, &'static str); 2] {
    match (request, basis) {
        (SignRequest::Transaction { .. }, _) => &TRANSACTION_DECOYS,
        (_, Basis::Other { signs_in: true }) => &SIGNATURE_DECOYS,
        _ => &DECOYS,
    }
}

/// The options for `request`, shuffled with `fill`, which has to be the system's secure random
/// source. `Ok(None)` for a request that gets no options.
///
/// # Errors
///
/// `Internal` when the random source fails: an unshuffled list would put the honest option
/// in a place a scam could rely on.
pub fn intent_options_with(
    request: &SignRequest,
    from: Address,
    now: u64,
    vaults: &[VaultRef],
    fill: &mut dyn FnMut(&mut [u8]) -> Result<(), SignError>,
) -> Result<Option<IntentOptions>, SignError> {
    let Some(derived) = derive(request, from, now, vaults) else {
        return Ok(None);
    };
    let mut chips = vec![IntentChip {
        id: ID_DERIVED.to_owned(),
        label: derived.label,
        kind: ChipKind::Derived,
    }];
    chips.extend(
        decoys_for(request, &derived.basis)
            .iter()
            .map(|(_, id, label)| IntentChip {
                id: (*id).to_owned(),
                label: (*label).to_owned(),
                kind: ChipKind::Decoy,
            }),
    );
    // "Not sure" stays last whatever the shuffle does with the rest.
    for last in (1..chips.len()).rev() {
        let mut bytes = [0u8; 8];
        fill(&mut bytes)?;
        let bound = u64::try_from(last + 1).map_err(|_| SignError::Internal)?;
        let pick =
            usize::try_from(u64::from_be_bytes(bytes) % bound).map_err(|_| SignError::Internal)?;
        chips.swap(last, pick);
    }
    chips.push(IntentChip {
        id: ID_NOT_SURE.to_owned(),
        label: "Not sure".to_owned(),
        kind: ChipKind::NotSure,
    });
    Ok(Some(IntentOptions {
        chips,
        does: derived.does,
        row: derived.row,
    }))
}

/// [`intent_options_with`] with the operating system's random source.
///
/// # Errors
///
/// As [`intent_options_with`].
pub fn intent_options(
    request: &SignRequest,
    from: Address,
    now: u64,
    vaults: &[VaultRef],
) -> Result<Option<IntentOptions>, SignError> {
    intent_options_with(request, from, now, vaults, &mut |bytes| {
        getrandom::fill(bytes).map_err(|_| SignError::Internal)
    })
}

/// The intent a picked option stands for. The option is looked up among those this request
/// is offered, so an id from another request or a made-up one is refused.
///
/// # Errors
///
/// `Refused` with `malformed_input` for an id this request was not offered.
pub fn intent_for_choice(
    request: &SignRequest,
    from: Address,
    now: u64,
    vaults: &[VaultRef],
    chip_id: &str,
) -> Result<Intent, SignError> {
    let refused = || SignError::Refused {
        reasons: vec![ReasonCode::MalformedInput],
    };
    let derived = derive(request, from, now, vaults).ok_or_else(refused)?;
    match chip_id {
        ID_DERIVED => Ok(Intent::Derived),
        ID_NOT_SURE => Ok(Intent::NotSure),
        other => decoys_for(request, &derived.basis)
            .iter()
            .find(|(_, id, _)| *id == other)
            .map(|(pretext, ..)| Intent::Decoy(*pretext))
            .ok_or_else(refused),
    }
}

/// Whether `request` may be signed with `intent`. Where options are offered the question has
/// to have been answered, and only with the core's own derived option or "Not sure": a missing
/// or any other intent is not one this request can be signed with.
#[cfg(feature = "signer")]
pub(crate) fn intent_is_offered(
    request: &SignRequest,
    from: Address,
    now: u64,
    vaults: &[VaultRef],
    intent: Option<&Intent>,
) -> bool {
    matches!(intent, Some(Intent::Derived | Intent::NotSure))
        || derive(request, from, now, vaults).is_none()
}

/// The card for an operator grant: who, over which collection and for how long. `None` unless
/// the call is exactly a top-level `setApprovalForAll(operator, true)`.
pub(crate) fn operator_grant(
    chain_id: u64,
    to: Address,
    value: U256,
    call: &Call,
) -> Option<OperatorGrant> {
    let Call::SetApprovalForAll {
        operator,
        approved: true,
    } = call
    else {
        return None;
    };
    let collection_label = decode::contract_name(chain_id, to)
        .map(str::to_owned)
        .or_else(|| tokens::lookup(chain_id, to).map(|listed| listed.symbol.clone()))
        .unwrap_or_else(|| short(to));
    Some(OperatorGrant {
        operator: *operator,
        operator_label: party(chain_id, *operator),
        operator_verified: decode::contract_name(chain_id, *operator).is_some(),
        collection: to,
        collection_label,
        all_items: true,
        lasts: "Until you revoke it".to_owned(),
        leaves_nothing_now: value.is_zero(),
    })
}
