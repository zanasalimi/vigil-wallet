//! What the app hands to the signing policy, and the checks that turn it into the core's
//! types. Strings that hold addresses and amounts are parsed strictly here; whatever does not
//! parse is refused as malformed input.

use std::str::FromStr;
use std::sync::Arc;

use alloy_primitives::{Address, U256};
use vigil_core::policy as core;

use super::summary::Asset;
use super::{ReasonCode, SignError};
use crate::vault::AdminTicket;

/// Which key signs. A verdict counts only if it names this signer's address.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Signer {
    /// `m/44'/60'/0'/0/index`, index below 2^31.
    Derived { index: u32 },
    /// 0 to 7, as listed by the wallet's imported keys.
    Imported { slot: u8 },
}

impl From<Signer> for core::Signer {
    fn from(signer: Signer) -> Self {
        match signer {
            Signer::Derived { index } => Self::Derived { index },
            Signer::Imported { slot } => Self::Imported { slot },
        }
    }
}

impl From<core::Signer> for Signer {
    fn from(signer: core::Signer) -> Self {
        match signer {
            core::Signer::Derived { index } => Self::Derived { index },
            core::Signer::Imported { slot } => Self::Imported { slot },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum SignRequest {
    /// Unsigned EIP-2718 or EIP-155 legacy encoding.
    Transaction {
        signer: Signer,
        chain_id: u64,
        tx: Vec<u8>,
    },
    PersonalMessage {
        signer: Signer,
        chain_id: u64,
        message: Vec<u8>,
    },
    /// EIP-712 JSON.
    TypedData {
        signer: Signer,
        chain_id: u64,
        json: Vec<u8>,
    },
    /// An owner signature on a Safe transaction. `ticket` is set only for an admin change the
    /// core built itself; without it, admin calls to the Safe are refused.
    SafeTx {
        signer: Signer,
        tx: crate::vault::SafeTx,
        ticket: Option<Arc<AdminTicket>>,
    },
    /// The one transaction that creates a vault. The core builds it from the parameters.
    VaultCreate {
        signer: Signer,
        params: crate::vault::VaultParams,
        nonce: u64,
        /// Wei, decimal.
        max_fee_per_gas: String,
        /// Wei, decimal.
        max_priority_fee_per_gas: String,
    },
}

impl TryFrom<&SignRequest> for core::SignRequest {
    type Error = SignError;

    fn try_from(request: &SignRequest) -> Result<Self, SignError> {
        Ok(match request {
            SignRequest::Transaction {
                signer,
                chain_id,
                tx,
            } => Self::Transaction {
                signer: (*signer).into(),
                chain_id: *chain_id,
                tx: tx.clone(),
            },
            SignRequest::PersonalMessage {
                signer,
                chain_id,
                message,
            } => Self::PersonalMessage {
                signer: (*signer).into(),
                chain_id: *chain_id,
                message: message.clone(),
            },
            SignRequest::TypedData {
                signer,
                chain_id,
                json,
            } => Self::TypedData {
                signer: (*signer).into(),
                chain_id: *chain_id,
                json: json.clone(),
            },
            SignRequest::SafeTx { signer, tx, ticket } => Self::SafeTx {
                signer: (*signer).into(),
                tx: tx.try_into()?,
                ticket: ticket.as_ref().map(|ticket| ticket.inner.clone()),
            },
            SignRequest::VaultCreate {
                signer,
                params,
                nonce,
                max_fee_per_gas,
                max_priority_fee_per_gas,
            } => Self::VaultCreate {
                signer: (*signer).into(),
                params: params.try_into()?,
                nonce: *nonce,
                max_fee_per_gas: parse_amount(max_fee_per_gas)?,
                max_priority_fee_per_gas: parse_amount(max_priority_fee_per_gas)?,
            },
        })
    }
}

/// A signed server response with the request it answers.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Verdict {
    /// Signed simulation, risk or intent response.
    pub envelope: Vec<u8>,
    /// Hash of the request that produced it.
    pub request_hash: Vec<u8>,
    /// Newest head from the app's RPCs minus 64.
    pub min_block: u64,
}

impl From<&Verdict> for core::Verdict {
    fn from(verdict: &Verdict) -> Self {
        Self {
            envelope: verdict.envelope.clone(),
            request_hash: verdict.request_hash.clone(),
            min_block: verdict.min_block,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum Requester {
    /// Built by the app's own send flow.
    Wallet,
    /// WalletConnect peer host: lowercase ASCII, IDNs as A-labels, at most 253 characters.
    Dapp { domain: String },
}

impl From<Requester> for core::Requester {
    fn from(requester: Requester) -> Self {
        match requester {
            Requester::Wallet => Self::Wallet,
            Requester::Dapp { domain } => Self::Dapp { domain },
        }
    }
}

impl From<core::Requester> for Requester {
    fn from(requester: core::Requester) -> Self {
        match requester {
            core::Requester::Wallet => Self::Wallet,
            core::Requester::Dapp { domain } => Self::Dapp { domain },
        }
    }
}

/// Token metadata the app read from its token lists or the chain. Shown only for tokens the
/// core's own list does not have, and then marked as unchecked.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AssetInfo {
    /// EIP-55 address on the request's chain.
    pub token: String,
    /// Sanitised by the core before display.
    pub symbol: String,
    /// `0..=36`; anything else makes the token's amounts unreadable.
    pub decimals: u8,
    /// What the app believes. The core decides from its own list and ignores this.
    pub listed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChainHead {
    /// Wei, decimal.
    pub base_fee_per_gas: String,
    pub gas_limit: u64,
    /// Unix seconds of the newest block the app saw. Held against the system clock, which
    /// can be set wrong.
    pub timestamp: u64,
}

/// What the app knows besides the bytes. Every field can only add reasons or display data:
/// nothing here can make an outcome less severe than the request and verdicts alone allow.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SignContext {
    pub requester: Requester,
    /// Only codes the registry marks as raised by the app; duplicates are ignored.
    pub client_cautions: Vec<ReasonCode>,
    /// At most 64.
    pub assets: Vec<AssetInfo>,
    /// Latest block from the app's RPCs.
    pub head: Option<ChainHead>,
    /// Wei, decimal; the OP-stack L1 data fee, shown as an estimate.
    pub l1_fee_estimate: Option<String>,
    /// The user's answer to "What were you trying to do?". `None` for requests the wallet
    /// built itself, which carry their own intent.
    pub intent: Option<Intent>,
    /// The vaults this install is paired for, from its sealed store; empty when it has none.
    /// A guardian signs only for these, and a wallet never signs a call to their cancellers.
    pub vaults: Vec<VaultRef>,
    /// Permit2's raw answers to the reads `permit2_allowance_reads` listed for a Permit2 permit.
    /// A permit whose nonce is not the one Permit2 holds, or whose read is missing, is blocked.
    pub permit2_reads: Vec<Permit2Read>,
}

/// One answer to Permit2's `allowance(owner, token, spender)`, unread: three 32-byte words.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Permit2Read {
    pub token: String,
    pub spender: String,
    pub result: Vec<u8>,
}

/// Which end of a vault this install holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum VaultRole {
    Owner,
    Guardian,
}

impl From<core::VaultRole> for VaultRole {
    fn from(role: core::VaultRole) -> Self {
        match role {
            core::VaultRole::Owner => Self::Owner,
            core::VaultRole::Guardian => Self::Guardian,
        }
    }
}

impl From<VaultRole> for core::VaultRole {
    fn from(role: VaultRole) -> Self {
        match role {
            VaultRole::Owner => Self::Owner,
            VaultRole::Guardian => Self::Guardian,
        }
    }
}

/// A paired vault and the role this install holds for it. Addresses are EIP-55.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultRef {
    /// Only an owner's own vault relaxes the rules for calls to it; the phone that guards it
    /// gets the guardian's rules instead.
    pub role: VaultRole,
    pub chain_id: u64,
    pub safe: String,
    pub delay: String,
    pub canceller: String,
    /// The guardian recorded at pairing. The zero address when none is recorded.
    pub guardian: String,
    /// The owner account recorded at pairing.
    pub owner: String,
}

impl TryFrom<&VaultRef> for core::VaultRef {
    type Error = SignError;

    fn try_from(vault: &VaultRef) -> Result<Self, SignError> {
        Ok(Self {
            role: vault.role.into(),
            chain_id: vault.chain_id,
            safe: parse_address(&vault.safe)?,
            delay: parse_address(&vault.delay)?,
            canceller: parse_address(&vault.canceller)?,
            guardian: parse_address(&vault.guardian)?,
            owner: parse_address(&vault.owner)?,
        })
    }
}

/// What the user said they meant to do. The core compares it with what the request does.
/// Amounts are decimal strings; addresses are EIP-55.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum Intent {
    Send {
        asset: Asset,
        recipient: String,
        amount: String,
    },
    Swap {
        sell: Asset,
        sell_amount: String,
        buy: Asset,
        buy_min: Option<String>,
    },
    Approve {
        asset: Asset,
        amount: Option<String>,
    },
    SignIn,
    NotSure,
    /// The option the core derived from the request. Build it only with `intent_for_choice`.
    Derived,
    /// An option of another kind than the request. Build it only with `intent_for_choice`.
    Decoy {
        pretext: Pretext,
    },
}

/// What a decoy option claims the request is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Pretext {
    Claim,
    SignIn,
    Send,
    Swap,
}

fn asset_to_core(asset: &Asset) -> Result<core::Asset, SignError> {
    Ok(match asset {
        Asset::Native => core::Asset::Native,
        Asset::Erc20 { token } => core::Asset::Erc20 {
            token: parse_address(token)?,
        },
        Asset::Erc721 { token, token_id } => core::Asset::Erc721 {
            token: parse_address(token)?,
            token_id: parse_amount(token_id)?,
        },
        Asset::Erc1155 { token, token_id } => core::Asset::Erc1155 {
            token: parse_address(token)?,
            token_id: parse_amount(token_id)?,
        },
    })
}

impl TryFrom<&Intent> for core::Intent {
    type Error = SignError;

    fn try_from(intent: &Intent) -> Result<Self, SignError> {
        Ok(match intent {
            Intent::Send {
                asset,
                recipient,
                amount,
            } => Self::Send {
                asset: asset_to_core(asset)?,
                recipient: parse_address(recipient)?,
                amount: parse_amount(amount)?,
            },
            Intent::Swap {
                sell,
                sell_amount,
                buy,
                buy_min,
            } => Self::Swap {
                sell: asset_to_core(sell)?,
                sell_amount: parse_amount(sell_amount)?,
                buy: asset_to_core(buy)?,
                buy_min: buy_min.as_deref().map(parse_amount).transpose()?,
            },
            Intent::Approve { asset, amount } => Self::Approve {
                asset: asset_to_core(asset)?,
                amount: amount.as_deref().map(parse_amount).transpose()?,
            },
            Intent::SignIn => Self::SignIn,
            Intent::NotSure => Self::NotSure,
            Intent::Derived => Self::Derived,
            Intent::Decoy { pretext } => Self::Decoy(match pretext {
                Pretext::Claim => core::Pretext::Claim,
                Pretext::SignIn => core::Pretext::SignIn,
                Pretext::Send => core::Pretext::Send,
                Pretext::Swap => core::Pretext::Swap,
            }),
        })
    }
}

impl From<core::Intent> for Intent {
    fn from(intent: core::Intent) -> Self {
        match intent {
            core::Intent::Send {
                asset,
                recipient,
                amount,
            } => Self::Send {
                asset: asset.into(),
                recipient: recipient.to_string(),
                amount: amount.to_string(),
            },
            core::Intent::Swap {
                sell,
                sell_amount,
                buy,
                buy_min,
            } => Self::Swap {
                sell: sell.into(),
                sell_amount: sell_amount.to_string(),
                buy: buy.into(),
                buy_min: buy_min.map(|m| m.to_string()),
            },
            core::Intent::Approve { asset, amount } => Self::Approve {
                asset: asset.into(),
                amount: amount.map(|a| a.to_string()),
            },
            core::Intent::SignIn => Self::SignIn,
            core::Intent::NotSure => Self::NotSure,
            core::Intent::Derived => Self::Derived,
            core::Intent::Decoy(pretext) => Self::Decoy {
                pretext: match pretext {
                    core::Pretext::Claim => Pretext::Claim,
                    core::Pretext::SignIn => Pretext::SignIn,
                    core::Pretext::Send => Pretext::Send,
                    core::Pretext::Swap => Pretext::Swap,
                },
            },
        }
    }
}

fn malformed() -> SignError {
    SignError::Refused {
        reasons: vec![ReasonCode::MalformedInput],
    }
}

/// An address as the app writes it. Case is not significant here: the core always prints the
/// EIP-55 form.
pub(crate) fn parse_address(text: &str) -> Result<Address, SignError> {
    if text.len() != 42 {
        return Err(malformed());
    }
    Address::from_str(text).map_err(|_| malformed())
}

/// A base-10 integer with no sign, no leading zeros and no more digits than `U256` has.
pub(crate) fn parse_amount(text: &str) -> Result<U256, SignError> {
    let plain = !text.is_empty()
        && text.len() <= 78
        && text.bytes().all(|byte| byte.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'));
    if !plain {
        return Err(malformed());
    }
    U256::from_str_radix(text, 10).map_err(|_| malformed())
}

impl TryFrom<&SignContext> for core::SignContext {
    type Error = SignError;

    fn try_from(context: &SignContext) -> Result<Self, SignError> {
        let assets = context
            .assets
            .iter()
            .map(|asset| {
                Ok(core::AssetInfo {
                    token: parse_address(&asset.token)?,
                    symbol: asset.symbol.clone(),
                    decimals: asset.decimals,
                    listed: asset.listed,
                })
            })
            .collect::<Result<Vec<_>, SignError>>()?;
        let head = context
            .head
            .as_ref()
            .map(|head| {
                Ok::<_, SignError>(core::ChainHead {
                    base_fee_per_gas: parse_amount(&head.base_fee_per_gas)?,
                    gas_limit: head.gas_limit,
                    timestamp: head.timestamp,
                })
            })
            .transpose()?;
        Ok(Self {
            requester: context.requester.clone().into(),
            client_cautions: context
                .client_cautions
                .iter()
                .map(|code| (*code).into())
                .collect(),
            assets,
            head,
            l1_fee_estimate: context
                .l1_fee_estimate
                .as_deref()
                .map(parse_amount)
                .transpose()?,
            intent: context.intent.as_ref().map(TryInto::try_into).transpose()?,
            vaults: context
                .vaults
                .iter()
                .map(core::VaultRef::try_from)
                .collect::<Result<Vec<_>, SignError>>()?,
            permit2_reads: context
                .permit2_reads
                .iter()
                .map(|read| {
                    Ok(core::Permit2Read {
                        token: parse_address(&read.token)?,
                        spender: parse_address(&read.spender)?,
                        result: read.result.clone(),
                    })
                })
                .collect::<Result<Vec<_>, SignError>>()?,
        })
    }
}
