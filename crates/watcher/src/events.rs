//! Turns raw logs into flags and transfer observations.
//!
//! Decoding is strict: a log with the right first topic but the wrong shape (an ERC-721
//! `Transfer`, a truncated data field) is dropped rather than guessed at.

use std::collections::HashMap;

use alloy_primitives::{Address, B256};
use alloy_sol_types::{SolCall, SolEvent, sol};

use crate::burst::TransferObservation;
use crate::types::{ChainId, FlagKind, NewFlag, RawLog};

sol! {
    event Upgraded(address indexed implementation);
    event AdminChanged(address previousAdmin, address newAdmin);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event Transfer(address indexed from, address indexed to, uint256 value);

    // Zodiac Delay module.
    event TransactionAdded(
        uint256 indexed queueNonce,
        bytes32 indexed txHash,
        address to,
        uint256 value,
        bytes data,
        uint8 operation
    );
    event TxCooldownSet(uint256 cooldown);
    event TxExpirationSet(uint256 expiration);
    event TxNonceSet(uint256 nonce);

    // Safe module management.
    event EnabledModule(address module);
    event DisabledModule(address module);

    function txExpiration() external view returns (uint256);
}

pub use txExpirationCall as TxExpirationCall;

/// Topics of the chain-wide query.
pub fn global_topics() -> Vec<B256> {
    vec![
        Upgraded::SIGNATURE_HASH,
        AdminChanged::SIGNATURE_HASH,
        OwnershipTransferred::SIGNATURE_HASH,
        Transfer::SIGNATURE_HASH,
    ]
}

/// Topics of the query restricted to watched vault addresses.
pub fn vault_topics() -> Vec<B256> {
    vec![
        TransactionAdded::SIGNATURE_HASH,
        TxCooldownSet::SIGNATURE_HASH,
        TxExpirationSet::SIGNATURE_HASH,
        TxNonceSet::SIGNATURE_HASH,
        EnabledModule::SIGNATURE_HASH,
        DisabledModule::SIGNATURE_HASH,
    ]
}

pub enum GlobalEvent {
    Flag(NewFlag),
    Transfer(TransferObservation),
}

pub fn decode_global(chain_id: ChainId, log: &RawLog) -> Option<GlobalEvent> {
    let topic0 = *log.topics.first()?;
    let flag = |address: Address, kind: FlagKind| {
        GlobalEvent::Flag(NewFlag {
            chain_id,
            address,
            kind,
            block_number: log.block_number,
            tx_hash: Some(log.tx_hash),
            log_index: Some(log.log_index),
        })
    };

    if topic0 == Upgraded::SIGNATURE_HASH {
        Upgraded::decode_raw_log(log.topics.iter().copied(), &log.data).ok()?;
        Some(flag(log.address, FlagKind::ProxyUpgrade))
    } else if topic0 == AdminChanged::SIGNATURE_HASH {
        let event = AdminChanged::decode_raw_log(log.topics.iter().copied(), &log.data).ok()?;
        // The first assignment happens while the proxy is being deployed.
        (event.previousAdmin != Address::ZERO).then(|| flag(log.address, FlagKind::OwnershipChange))
    } else if topic0 == OwnershipTransferred::SIGNATURE_HASH {
        let event =
            OwnershipTransferred::decode_raw_log(log.topics.iter().copied(), &log.data).ok()?;
        (event.previousOwner != Address::ZERO).then(|| flag(log.address, FlagKind::OwnershipChange))
    } else if topic0 == Transfer::SIGNATURE_HASH {
        let event = Transfer::decode_raw_log(log.topics.iter().copied(), &log.data).ok()?;
        Some(GlobalEvent::Transfer(TransferObservation {
            token: log.address,
            from: event.from,
            to: event.to,
            value: event.value,
            block_number: log.block_number,
            tx_hash: log.tx_hash,
            log_index: log.log_index,
        }))
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VaultRole {
    Safe,
    DelayModule,
}

/// Maps each watched contract to its role and to the Safe that identifies the vault.
pub type VaultIndex = HashMap<Address, (VaultRole, Address)>;

pub fn decode_vault(chain_id: ChainId, index: &VaultIndex, log: &RawLog) -> Vec<NewFlag> {
    let (Some(&(role, safe)), Some(&topic0)) = (index.get(&log.address), log.topics.first()) else {
        return Vec::new();
    };
    let flag = |kind: FlagKind| NewFlag {
        chain_id,
        address: safe,
        kind,
        block_number: log.block_number,
        tx_hash: Some(log.tx_hash),
        log_index: Some(log.log_index),
    };
    let topics = || log.topics.iter().copied();

    match role {
        VaultRole::DelayModule => {
            if topic0 == TransactionAdded::SIGNATURE_HASH {
                match TransactionAdded::decode_raw_log(topics(), &log.data) {
                    Ok(_) => vec![flag(FlagKind::VaultTxQueued)],
                    Err(_) => Vec::new(),
                }
            } else if topic0 == TxCooldownSet::SIGNATURE_HASH {
                match TxCooldownSet::decode_raw_log(topics(), &log.data) {
                    Ok(_) => vec![flag(FlagKind::VaultConfigChange)],
                    Err(_) => Vec::new(),
                }
            } else if topic0 == TxNonceSet::SIGNATURE_HASH {
                match TxNonceSet::decode_raw_log(topics(), &log.data) {
                    Ok(_) => vec![flag(FlagKind::VaultConfigChange)],
                    Err(_) => Vec::new(),
                }
            } else if topic0 == TxExpirationSet::SIGNATURE_HASH {
                match TxExpirationSet::decode_raw_log(topics(), &log.data) {
                    Ok(event) if event.expiration.is_zero() => {
                        vec![
                            flag(FlagKind::VaultConfigChange),
                            flag(FlagKind::VaultNoExpiry),
                        ]
                    }
                    Ok(_) => vec![flag(FlagKind::VaultConfigChange)],
                    Err(_) => Vec::new(),
                }
            } else {
                Vec::new()
            }
        }
        VaultRole::Safe => {
            let decoded = if topic0 == EnabledModule::SIGNATURE_HASH {
                EnabledModule::decode_raw_log(topics(), &log.data).is_ok()
            } else if topic0 == DisabledModule::SIGNATURE_HASH {
                DisabledModule::decode_raw_log(topics(), &log.data).is_ok()
            } else {
                false
            };
            if decoded {
                vec![flag(FlagKind::VaultConfigChange)]
            } else {
                Vec::new()
            }
        }
    }
}

pub fn expiration_call_data() -> alloy_primitives::Bytes {
    txExpirationCall {}.abi_encode().into()
}

/// `None` when the return data is not a single word.
pub fn decode_expiration(ret: &[u8]) -> Option<alloy_primitives::U256> {
    txExpirationCall::abi_decode_returns(ret).ok()
}

#[cfg(test)]
mod tests {
    use alloy_primitives::{Bytes, U256, address};
    use alloy_sol_types::SolValue;

    use super::*;

    const CHAIN: ChainId = 1;
    const CONTRACT: Address = address!("00000000000000000000000000000000000000c1");
    const SAFE: Address = address!("00000000000000000000000000000000000000a1");
    const MODULE: Address = address!("00000000000000000000000000000000000000b1");

    fn pad(a: Address) -> B256 {
        a.into_word()
    }

    fn log(address: Address, topics: Vec<B256>, data: Vec<u8>) -> RawLog {
        RawLog {
            address,
            topics,
            data: Bytes::from(data),
            block_number: 10,
            tx_hash: B256::repeat_byte(7),
            log_index: 3,
        }
    }

    fn index() -> VaultIndex {
        HashMap::from([
            (SAFE, (VaultRole::Safe, SAFE)),
            (MODULE, (VaultRole::DelayModule, SAFE)),
        ])
    }

    fn kinds(flags: &[NewFlag]) -> Vec<FlagKind> {
        flags.iter().map(|f| f.kind).collect()
    }

    #[test]
    fn upgraded_flags_the_emitting_contract() {
        let l = log(
            CONTRACT,
            vec![Upgraded::SIGNATURE_HASH, pad(Address::repeat_byte(9))],
            vec![],
        );
        let Some(GlobalEvent::Flag(f)) = decode_global(CHAIN, &l) else {
            panic!("no flag")
        };
        assert_eq!((f.address, f.kind), (CONTRACT, FlagKind::ProxyUpgrade));
        assert_eq!(f.tx_hash, Some(B256::repeat_byte(7)));
    }

    #[test]
    fn admin_change_flags_unless_it_is_the_first_assignment() {
        let changed = (Address::repeat_byte(1), Address::repeat_byte(2)).abi_encode_params();
        let first = (Address::ZERO, Address::repeat_byte(2)).abi_encode_params();
        let l = log(CONTRACT, vec![AdminChanged::SIGNATURE_HASH], changed);
        assert!(
            matches!(decode_global(CHAIN, &l), Some(GlobalEvent::Flag(f)) if f.kind == FlagKind::OwnershipChange)
        );
        let l = log(CONTRACT, vec![AdminChanged::SIGNATURE_HASH], first);
        assert!(decode_global(CHAIN, &l).is_none());
    }

    #[test]
    fn ownership_transfer_ignores_the_initial_owner() {
        let topics = |prev| {
            vec![
                OwnershipTransferred::SIGNATURE_HASH,
                pad(prev),
                pad(Address::repeat_byte(2)),
            ]
        };
        let l = log(CONTRACT, topics(Address::repeat_byte(1)), vec![]);
        assert!(
            matches!(decode_global(CHAIN, &l), Some(GlobalEvent::Flag(f)) if f.kind == FlagKind::OwnershipChange)
        );
        assert!(decode_global(CHAIN, &log(CONTRACT, topics(Address::ZERO), vec![])).is_none());
    }

    #[test]
    fn erc20_transfer_decodes_and_erc721_is_dropped() {
        let data = U256::from(5).abi_encode();
        let erc20 = log(
            CONTRACT,
            vec![
                Transfer::SIGNATURE_HASH,
                pad(Address::repeat_byte(1)),
                pad(Address::repeat_byte(2)),
            ],
            data.clone(),
        );
        let Some(GlobalEvent::Transfer(t)) = decode_global(CHAIN, &erc20) else {
            panic!("no transfer")
        };
        assert_eq!((t.token, t.value), (CONTRACT, U256::from(5)));

        let erc721 = log(
            CONTRACT,
            vec![
                Transfer::SIGNATURE_HASH,
                pad(Address::repeat_byte(1)),
                pad(Address::repeat_byte(2)),
                B256::repeat_byte(3),
            ],
            vec![],
        );
        assert!(decode_global(CHAIN, &erc721).is_none());
    }

    #[test]
    fn malformed_data_is_dropped() {
        let l = log(
            CONTRACT,
            vec![
                Transfer::SIGNATURE_HASH,
                pad(Address::repeat_byte(1)),
                pad(Address::repeat_byte(2)),
            ],
            vec![1, 2, 3],
        );
        assert!(decode_global(CHAIN, &l).is_none());
    }

    #[test]
    fn delay_events_flag_the_safe() {
        let queued = log(
            MODULE,
            vec![
                TransactionAdded::SIGNATURE_HASH,
                B256::ZERO,
                B256::repeat_byte(4),
            ],
            TransactionAdded {
                queueNonce: U256::ZERO,
                txHash: B256::repeat_byte(4),
                to: Address::repeat_byte(5),
                value: U256::from(1),
                data: Bytes::new(),
                operation: 0,
            }
            .encode_data(),
        );
        let flags = decode_vault(CHAIN, &index(), &queued);
        assert_eq!(kinds(&flags), vec![FlagKind::VaultTxQueued]);
        assert_eq!(flags[0].address, SAFE);

        let cooldown = log(
            MODULE,
            vec![TxCooldownSet::SIGNATURE_HASH],
            U256::from(60).abi_encode(),
        );
        assert_eq!(
            kinds(&decode_vault(CHAIN, &index(), &cooldown)),
            vec![FlagKind::VaultConfigChange]
        );
        let nonce = log(
            MODULE,
            vec![TxNonceSet::SIGNATURE_HASH],
            U256::from(9).abi_encode(),
        );
        assert_eq!(
            kinds(&decode_vault(CHAIN, &index(), &nonce)),
            vec![FlagKind::VaultConfigChange]
        );
    }

    #[test]
    fn zero_expiration_adds_a_no_expiry_flag() {
        let zero = log(
            MODULE,
            vec![TxExpirationSet::SIGNATURE_HASH],
            U256::ZERO.abi_encode(),
        );
        assert_eq!(
            kinds(&decode_vault(CHAIN, &index(), &zero)),
            vec![FlagKind::VaultConfigChange, FlagKind::VaultNoExpiry]
        );
        let set = log(
            MODULE,
            vec![TxExpirationSet::SIGNATURE_HASH],
            U256::from(86_400).abi_encode(),
        );
        assert_eq!(
            kinds(&decode_vault(CHAIN, &index(), &set)),
            vec![FlagKind::VaultConfigChange]
        );
    }

    #[test]
    fn module_changes_count_only_from_the_safe() {
        let data = Address::repeat_byte(8).abi_encode();
        let from_safe = log(SAFE, vec![EnabledModule::SIGNATURE_HASH], data.clone());
        assert_eq!(
            kinds(&decode_vault(CHAIN, &index(), &from_safe)),
            vec![FlagKind::VaultConfigChange]
        );
        let disabled = log(SAFE, vec![DisabledModule::SIGNATURE_HASH], data.clone());
        assert_eq!(
            kinds(&decode_vault(CHAIN, &index(), &disabled)),
            vec![FlagKind::VaultConfigChange]
        );
        let from_module = log(MODULE, vec![EnabledModule::SIGNATURE_HASH], data.clone());
        assert!(decode_vault(CHAIN, &index(), &from_module).is_empty());
        let stranger = log(CONTRACT, vec![EnabledModule::SIGNATURE_HASH], data);
        assert!(decode_vault(CHAIN, &index(), &stranger).is_empty());
    }

    #[test]
    fn expiration_return_data_round_trips() {
        assert_eq!(
            decode_expiration(&U256::ZERO.abi_encode()),
            Some(U256::ZERO)
        );
        assert_eq!(decode_expiration(&[1, 2]), None);
        assert_eq!(expiration_call_data().len(), 4);
    }
}
