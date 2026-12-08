//! Decoders that turn exactly the bytes a user is asked to sign into a human-readable
//! [`Summary`]. Every decoder is pure, bounded in work and never panics on hostile input.

mod abi;
mod authorization;
mod calldata;
mod personal;
mod rlp;
mod summary;
mod text;
mod tx;
mod typed_data;
mod typed_known;

pub use authorization::decode_authorization;
pub use calldata::{
    Arg, Call, MultiSendTx, Nested, Permit2Details, SafeAdminFn, decode_calldata, describe_call,
    selectors,
};
pub use personal::{decode_personal_message, refuse_eth_sign};
pub use summary::{Item, ReasonCode, Refusal, Severity, Summary, SummaryKind};
pub use tx::decode_transaction;
pub use typed_data::decode_typed_data;

use alloy_primitives::{Address, address};

/// Longest nesting of multicall-style wrappers that is decoded. Deeper payloads are shown as red.
pub const MAX_CALL_DEPTH: usize = 4;
/// Upper bound on any single transaction, calldata or message accepted for decoding.
pub const MAX_INPUT_BYTES: usize = 128 * 1024;

/// Chain and policy inputs shared by every decoder.
#[derive(Debug, Clone, Copy)]
pub struct DecodeContext<'a> {
    /// Chain the user is asked to sign for.
    pub chain_id: u64,
    /// Delegation targets that EIP-7702 authorisations may point at.
    pub eip7702_allow_list: &'a [Address],
}

/// Official Safe `MultiSendCallOnly` deployments (v1.3.0 canonical and v1.4.1). `MultiSend`
/// itself is not listed: it allows nested delegate calls.
pub const MULTISEND_CALL_ONLY: [Address; 2] = [
    address!("40A2aCCbd92BCA938b02010E17A5b8929b49130D"),
    address!("9641d764fc13c8B624c04430C7356C1C7C8102e2"),
];
