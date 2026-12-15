//! Vaults: a Safe holding the funds, a Zodiac Delay that makes withdrawals wait, and a
//! canceller through which the guardian phone alone can stop a queued withdrawal. This module
//! knows the pinned contracts and builds and checks every call the app makes to them. It is
//! pure: reading the chain and sending transactions belong to the app.

mod abi;
mod admin;
mod canceller;
mod delay;
mod pad;
mod pins;
mod plan;
mod safe;
mod verify;

use alloy_primitives::{Address, U256};

#[cfg(feature = "signer")]
pub(crate) use plan::{Eip1559, encode_eip1559};
pub(crate) use safe::recover;

pub use admin::{
    AdminIntent, AdminTicket, Installed, ReplaceGuardian, replace_guardian_request,
    replace_guardian_request_matching, replace_guardian_request_with, replacement_guardian,
};
pub use delay::{
    DelayItem, DelayState, delay_execute_call, delay_item_hash, delay_queue_call,
    delay_release_request, delay_skip_expired_call, guardian_cancel_call,
};
#[cfg(feature = "signer")]
pub(crate) use pad::pad_guardian_address_list;
pub use pad::{PAD_DEPLOYER, PAD_OWNER, PadVault, pad_guardian_addresses, pad_vaults};
pub use pins::*;
pub use plan::{
    SetupStep, VaultConfig, VaultError, VaultField, VaultParams, VaultPlan, setup_batch,
    setup_preview, setup_safe_tx, setup_steps, setup_transaction, vault_plan,
};
pub use safe::{
    MultiSendCall, Operation, SafeSignature, SafeTx, batch_tx, multi_send_calldata, safe_exec_call,
    safe_tx_hash,
};
pub use verify::{
    VaultSnapshot, canceller_guardian, config_from_chain, expected_canceller_code, is_delay_code,
    vault_read_calls, vault_verify,
};

use crate::policy::{ReasonCode, SignError};

/// A call for the app to send or read. Empty `data` on a read means `eth_getCode` of `to`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChainCall {
    pub to: Address,
    pub data: Vec<u8>,
    pub value: U256,
}

pub(crate) fn refused(reason: ReasonCode) -> SignError {
    SignError::Refused {
        reasons: vec![reason],
    }
}
