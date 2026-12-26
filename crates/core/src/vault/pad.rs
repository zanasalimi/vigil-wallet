//! Stand-in vaults that fill every vault slot a persona does not use. A pad is deployed with a
//! throwaway deployer key as its only owner so that one Safe transaction can enable the Delay
//! and hand the Safe to a burn address. After that nobody can sign for it, so nobody can ever
//! move funds through it, and on chain it reads like a vault apart from its owner. Addresses
//! are fixed by the pinned factories and the deployer, so every install derives the same list.

use alloy_primitives::{Address, B256, U256, address, keccak256};

use super::abi::{self, Token};
use super::pins::{
    BASE_SEPOLIA, COOLDOWNS_SECS, DELAY_EXPIRATION_SECS, DELAY_MASTER_COPY, MAX_OWNED_VAULTS,
    MODULE_PROXY_FACTORY, SAFE_PROXY_FACTORY, SAFE_SINGLETON, VAULT_SLOTS,
};
use super::plan::{SetupStep, delay_address, delay_initializer, safe_address, safe_initializer};
use super::safe::{MultiSendCall, SafeTx, batch_tx};

/// Nobody holds the key of this address, so a pad Safe can never sign.
pub const PAD_OWNER: Address = address!("000000000000000000000000000000000000dEaD");

/// The throwaway key that creates the pads and hands them over. Its private key lives on the
/// machine that deploys them, never in a repository, and is useless once the pads are handed over.
pub const PAD_DEPLOYER: Address = address!("E8a6Ea49A7009707eF31F3177972E99f0797Ad80");

/// Where a Safe's list of owners starts.
const SENTINEL: Address = address!("0000000000000000000000000000000000000001");

/// How many pads a network has: one per vault slot, so an empty persona fills every slot.
/// Indices 0 to 3 stand in for owned vaults, 4 to 11 for guarded ones.
const PAD_COUNT: u8 = 12;

const _: () = assert!(PAD_COUNT as usize == VAULT_SLOTS);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PadVault {
    pub chain_id: u64,
    pub safe: Address,
    pub delay: Address,
    /// The two factory calls that deploy the pad, in order.
    pub steps: Vec<SetupStep>,
    /// The Safe transaction the deployer signs once the pad exists: enable the Delay, then
    /// swap the deployer out for the burn address.
    pub handover: SafeTx,
}

fn pad_salt(index: u8) -> B256 {
    keccak256([b"vigil-pad-vault-v2".as_slice(), &[index]].concat())
}

fn pad(chain_id: u64, index: u8) -> PadVault {
    let salt = pad_salt(index);
    let cooldown = COOLDOWNS_SECS[0];
    let safe = safe_address(PAD_DEPLOYER, salt);
    let delay = delay_address(safe, cooldown, salt);
    let create_safe = abi::call(
        "createProxyWithNonce(address,bytes,uint256)",
        &[
            Token::Address(SAFE_SINGLETON),
            Token::Bytes(safe_initializer(PAD_DEPLOYER)),
            Token::Uint(U256::from_be_bytes(salt.0)),
        ],
    );
    let create_delay = abi::call(
        "deployModule(address,bytes,uint256)",
        &[
            Token::Address(DELAY_MASTER_COPY),
            Token::Bytes(delay_initializer(safe, cooldown, DELAY_EXPIRATION_SECS)),
            Token::Uint(U256::from_be_bytes(salt.0)),
        ],
    );
    let handover = batch_tx(
        chain_id,
        safe,
        U256::ZERO,
        &[
            MultiSendCall {
                to: safe,
                value: U256::ZERO,
                data: abi::call("enableModule(address)", &[Token::Address(delay)]),
            },
            MultiSendCall {
                to: safe,
                value: U256::ZERO,
                data: abi::call(
                    "swapOwner(address,address,address)",
                    &[
                        Token::Address(SENTINEL),
                        Token::Address(PAD_DEPLOYER),
                        Token::Address(PAD_OWNER),
                    ],
                ),
            },
        ],
    );
    PadVault {
        chain_id,
        safe,
        delay,
        steps: vec![
            SetupStep {
                to: SAFE_PROXY_FACTORY,
                value: U256::ZERO,
                data: create_safe,
            },
            SetupStep {
                to: MODULE_PROXY_FACTORY,
                value: U256::ZERO,
                data: create_delay,
            },
        ],
        handover,
    }
}

/// The pads of `chain_id`; empty where vaults are not offered.
#[must_use]
pub fn pad_vaults(chain_id: u64) -> Vec<PadVault> {
    if chain_id != BASE_SEPOLIA {
        return Vec::new();
    }
    (0..PAD_COUNT).map(|i| pad(chain_id, i)).collect()
}

/// The address whose balance a guarded slot reads when it holds a pad: the tail of a hash of
/// a public string, so no key exists for it and nothing is ever sent to it on purpose.
fn pad_guardian_address(index: u8) -> Address {
    Address::from_word(keccak256(
        [b"vigil-pad-guardian-v1".as_slice(), &[index]].concat(),
    ))
}

/// The pad guardian address of every guarded slot, in slot order, on any chain.
pub(crate) fn pad_guardian_address_list() -> Vec<Address> {
    (0..PAD_COUNT)
        .skip(MAX_OWNED_VAULTS)
        .map(pad_guardian_address)
        .collect()
}

/// The guardian addresses of the guarded slots' pads of `chain_id`, in slot order; empty where
/// vaults are not offered.
#[must_use]
pub fn pad_guardian_addresses(chain_id: u64) -> Vec<Address> {
    if chain_id != BASE_SEPOLIA {
        return Vec::new();
    }
    pad_guardian_address_list()
}
