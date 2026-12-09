//! Inert vaults the decoy persona can show next to its decoy vault. Each is a Safe whose only
//! owner is a burn address and a Delay with nothing enabled, so nobody can ever move funds
//! through it. Their addresses are fixed by the pinned factories, so every install derives the
//! same list and they can be deployed once, in advance, from any account.

use alloy_primitives::{Address, B256, U256, address, keccak256};

use super::abi::{self, Token};
use super::pins::{
    BASE_SEPOLIA, COOLDOWNS_SECS, DELAY_EXPIRATION_SECS, DELAY_MASTER_COPY, MODULE_PROXY_FACTORY,
    SAFE_PROXY_FACTORY, SAFE_SINGLETON,
};
use super::plan::{SetupStep, delay_address, delay_initializer, safe_address, safe_initializer};

/// Nobody holds the key of this address, so a pad Safe can never sign.
pub const PAD_OWNER: Address = address!("000000000000000000000000000000000000dEaD");

/// How many pads a network has. Equal to the vault cap, so a decoy can fill every slot.
const PAD_COUNT: u8 = 4;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PadVault {
    pub chain_id: u64,
    pub safe: Address,
    pub delay: Address,
    /// The two factory calls that deploy the pad, in order.
    pub steps: Vec<SetupStep>,
}

fn pad_salt(index: u8) -> B256 {
    keccak256([b"vigil-pad-vault-v1".as_slice(), &[index]].concat())
}

fn pad(chain_id: u64, index: u8) -> PadVault {
    let salt = pad_salt(index);
    let cooldown = COOLDOWNS_SECS[0];
    let safe = safe_address(PAD_OWNER, salt);
    let delay = delay_address(safe, cooldown, salt);
    let create_safe = abi::call(
        "createProxyWithNonce(address,bytes,uint256)",
        &[
            Token::Address(SAFE_SINGLETON),
            Token::Bytes(safe_initializer(PAD_OWNER)),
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
