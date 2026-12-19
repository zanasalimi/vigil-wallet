//! The options the signing sheet offers for "What were you trying to do?". The wording is
//! written here from the request's own bytes, so a dapp cannot choose the question, the answer
//! or what the answer is called: one option says what the request does, the others are
//! pretexts a scam would use, and an honest "not sure".

use alloy_primitives::{Address, U256};

use super::chain;
use super::format;
use super::types::{Asset, Intent, Pretext, SignError, SignRequest};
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
    /// In random order, so no kind sits in a fixed place.
    pub chips: Vec<IntentChip>,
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
}

pub(crate) struct Derived {
    pub basis: Basis,
    label: String,
}

impl Basis {
    fn grants(&self) -> bool {
        matches!(self, Self::Approve { .. } | Self::OperatorGrant { .. })
    }
}

/// Reads the request the way the policy does. `None` for anything that is not a plain send,
/// swap, approval, permit or operator grant: those get no options.
pub(crate) fn derive(request: &SignRequest, from: Address, now: u64) -> Option<Derived> {
    match request {
        SignRequest::Transaction { chain_id, tx, .. } => derive_transaction(*chain_id, tx),
        SignRequest::TypedData { chain_id, json, .. } => derive_permit(*chain_id, json, from, now),
        _ => None,
    }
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
        return Some(Derived {
            label: format!("Send {amount} to {}", party(chain_id, to)),
            basis: Basis::Send {
                asset: Asset::Native,
                recipient: to,
                amount: fields.value,
            },
        });
    }
    if !fields.value.is_zero() {
        return None;
    }
    match call {
        Call::Transfer {
            to: recipient,
            amount,
        } => Some(Derived {
            label: format!(
                "Send {} to {}",
                token_amount(chain_id, to, amount),
                party(chain_id, recipient)
            ),
            basis: Basis::Send {
                asset: Asset::Erc20 { token: to },
                recipient,
                amount,
            },
        }),
        Call::Approve { spender, value } if !spender.is_zero() => Some(Derived {
            label: spend_label(chain_id, to, spender, value),
            basis: Basis::Approve {
                token: to,
                spender,
                amount: value,
            },
        }),
        Call::SetApprovalForAll {
            operator,
            approved: true,
        } if !operator.is_zero() => Some(Derived {
            label: format!(
                "Let {} move every item you hold in {}",
                party(chain_id, operator),
                party(chain_id, to)
            ),
            basis: Basis::OperatorGrant {
                token: to,
                operator,
            },
        }),
        Call::Swap {
            token_in,
            token_out,
            amount_in,
            min_out,
            ..
        } => Some(Derived {
            label: format!(
                "Swap {} for {}",
                token_amount(chain_id, token_in, amount_in),
                token_name(chain_id, token_out)
            ),
            basis: Basis::Swap {
                sell: Asset::Erc20 { token: token_in },
                sell_amount: amount_in,
                buy: Asset::Erc20 { token: token_out },
                buy_min: min_out,
            },
        }),
        _ => None,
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
    Some(Derived {
        label: spend_label(chain_id, grant.token, grant.spender, grant.amount),
        basis: Basis::Approve {
            token: grant.token,
            spender: grant.spender,
            amount: grant.amount,
        },
    })
}

/// A spender or contract is named only by the core's own registry; anything else is its
/// shortened checksummed address. A name from a dapp's metadata never gets here.
fn party(chain_id: u64, address: Address) -> String {
    decode::contract_name(chain_id, address).map_or_else(|| short(address), str::to_owned)
}

fn short(address: Address) -> String {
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
fn spend_label(chain_id: u64, token: Address, spender: Address, amount: U256) -> String {
    let what = if is_broad_grant(chain_id, token, amount) {
        format!("all your {}", token_name(chain_id, token))
    } else {
        token_amount(chain_id, token, amount)
    };
    format!("Let {} use {what}", party(chain_id, spender))
}

/// The decoys for a request: a pretext that moves nothing for a grant, the one that gets
/// airdrop hunters to sign anything, and for a send or swap the other everyday kind.
fn decoys(basis: &Basis) -> Vec<(Pretext, &'static str, &'static str)> {
    let claim = (Pretext::Claim, "decoy_claim", "Claim an airdrop");
    if basis.grants() {
        return vec![
            claim,
            (Pretext::SignIn, "decoy_sign_in", "Sign in or verify wallet"),
        ];
    }
    let other = match basis {
        Basis::Send { .. } => (Pretext::Swap, "decoy_swap", "Swap tokens"),
        _ => (Pretext::Send, "decoy_send", "Send tokens"),
    };
    vec![claim, other]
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
    fill: &mut dyn FnMut(&mut [u8]) -> Result<(), SignError>,
) -> Result<Option<IntentOptions>, SignError> {
    let Some(derived) = derive(request, from, now) else {
        return Ok(None);
    };
    let mut chips = vec![IntentChip {
        id: ID_DERIVED.to_owned(),
        label: derived.label,
        kind: ChipKind::Derived,
    }];
    chips.extend(
        decoys(&derived.basis)
            .into_iter()
            .map(|(_, id, label)| IntentChip {
                id: id.to_owned(),
                label: label.to_owned(),
                kind: ChipKind::Decoy,
            }),
    );
    chips.push(IntentChip {
        id: ID_NOT_SURE.to_owned(),
        label: "Not sure".to_owned(),
        kind: ChipKind::NotSure,
    });
    for last in (1..chips.len()).rev() {
        let mut bytes = [0u8; 8];
        fill(&mut bytes)?;
        let bound = u64::try_from(last + 1).map_err(|_| SignError::Internal)?;
        let pick =
            usize::try_from(u64::from_be_bytes(bytes) % bound).map_err(|_| SignError::Internal)?;
        chips.swap(last, pick);
    }
    Ok(Some(IntentOptions { chips }))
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
) -> Result<Option<IntentOptions>, SignError> {
    intent_options_with(request, from, now, &mut |bytes| {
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
    chip_id: &str,
) -> Result<Intent, SignError> {
    let refused = || SignError::Refused {
        reasons: vec![ReasonCode::MalformedInput],
    };
    let derived = derive(request, from, now).ok_or_else(refused)?;
    match chip_id {
        ID_DERIVED => Ok(Intent::Derived),
        ID_NOT_SURE => Ok(Intent::NotSure),
        other => decoys(&derived.basis)
            .into_iter()
            .find(|(_, id, _)| *id == other)
            .map(|(pretext, ..)| Intent::Decoy(pretext))
            .ok_or_else(refused),
    }
}
