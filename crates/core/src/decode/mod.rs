//! Decoders that turn exactly the bytes a user is asked to sign into a human-readable
//! [`Summary`]. Every decoder is pure, bounded in work and never panics on hostile input.

pub(crate) mod abi;
mod authorization;
mod calldata;
mod personal;
mod rlp;
pub(crate) mod strict_json;
mod summary;
mod text;
mod tx;
mod typed_data;
mod typed_hash;
mod typed_known;

pub use authorization::decode_authorization;
pub use calldata::{
    Arg, Call, DelayAdminFn, DelayFn, MultiSendTx, Nested, Permit2Details, SafeAdminFn,
    decode_calldata, describe_call, selectors,
};
pub(crate) use calldata::{ROUTER_MSG_SENDER, leaf_calls, value_recipients};
pub use personal::{decode_personal_message, readable_message, refuse_eth_sign};
pub use summary::{
    DecodedCall, Delegation, Item, ReasonCode, Refusal, Severity, Summary, SummaryKind, TypedData,
    TypedDataKind, TypedDomain, TypedField, TypedGrant, TypedOrder, TypedOrderItem,
};
pub(crate) use text::is_unlimited;
pub use tx::{TransactionFields, decode_call, decode_transaction, transaction_fields};
pub use typed_data::{decode_typed_data, typed_data_digest};
#[cfg(feature = "signer")]
pub(crate) use typed_known::SEAPORT;
pub(crate) use typed_known::{PERMIT2, imitates_known_contract};

/// The name the core's own registry gives a contract, never one a dapp supplies.
pub(crate) fn contract_name(contract: alloy_primitives::Address) -> Option<&'static str> {
    typed_known::label(contract)
}

use alloy_primitives::{Address, address};

/// Longest nesting of multicall-style wrappers that is decoded. Deeper payloads are shown as red.
pub const MAX_CALL_DEPTH: usize = 3;
/// Upper bound on any single transaction, calldata or message accepted for decoding.
pub const MAX_INPUT_BYTES: usize = 128 * 1024;

/// Chain and policy inputs shared by every decoder.
#[derive(Debug, Clone, Copy)]
pub struct DecodeContext<'a> {
    /// Chain the user is asked to sign for.
    pub chain_id: u64,
    /// Unix seconds: the earlier of the system clock and the newest block timestamp, so a
    /// device clock set forward cannot make a long expiry look near.
    pub now: u64,
    /// The account that signs. Transfers out of it to someone else, and swap outputs that
    /// do not come back to it, are judged against this address.
    pub signer: Address,
    /// Delegation targets that EIP-7702 authorisations may point at.
    pub eip7702_allow_list: &'a [Address],
}

impl DecodeContext<'static> {
    /// A context whose allow-list is the one compiled into the core.
    pub fn new(chain_id: u64, now: u64, signer: Address) -> Self {
        Self {
            chain_id,
            now,
            signer,
            eip7702_allow_list: crate::eip7702::allow_list(chain_id),
        }
    }
}

/// Official Safe `MultiSendCallOnly` deployments (v1.3.0 canonical and v1.4.1). `MultiSend`
/// itself is not listed: it allows nested delegate calls.
pub const MULTISEND_CALL_ONLY: [Address; 2] = [
    address!("40A2aCCbd92BCA938b02010E17A5b8929b49130D"),
    address!("9641d764fc13c8B624c04430C7356C1C7C8102e2"),
];

/// A native amount as the sheet shows it: `0.001 ETH`, full precision, no rounding. A chain
/// without a known symbol keeps the raw wei so no value is hidden.
pub(crate) fn native_amount(chain_id: u64, wei: alloy_primitives::U256) -> String {
    crate::policy::chain::lookup(chain_id)
        .and_then(|chain| crate::policy::format::units(wei, 18, chain.native_symbol))
        .unwrap_or_else(|| format!("{wei} wei"))
}

/// A price per gas in gwei, with every digit kept.
pub(crate) fn gwei(wei: alloy_primitives::U256) -> String {
    crate::policy::format::units(wei, 9, "gwei").unwrap_or_else(|| format!("{wei} wei"))
}
