//! Turns raw logs into flags and transfer observations.
//!
//! Decoding is strict: a log with the right first topic but the wrong shape (an ERC-721
//! `Transfer`, a truncated data field) is dropped rather than guessed at.

use std::collections::HashMap;

use alloy_primitives::{Address, B256, U256, address, b256};
use alloy_sol_types::{SolCall, SolEvent, sol};

use crate::burst::TransferObservation;
use crate::facts::{
    ConfigFacts, FlagFacts, NoExpiryFacts, OwnerFacts, QueuedFacts, UpgradeFacts, VaultChange,
};
use crate::types::{ChainId, NewFlag, RawLog};

sol! {
    event Upgraded(address indexed implementation);
    event BeaconUpgraded(address indexed beacon);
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
    // The Safe reports every module call; the Zodiac Delay's own setTxNonce emits nothing, so a
    // cancel through the canceller module is seen only here.
    event ExecutionFromModuleSuccess(address indexed module);

    // Safe 1.4.1 indexes these arguments and the Zodiac modifier does not. The signature, and so
    // the topic, is the same either way; `single_address` reads both spellings.
    event EnabledModule(address module);
    event DisabledModule(address module);
    event AddedOwner(address owner);
    event RemovedOwner(address owner);
    event ChangedThreshold(uint256 threshold);
    event ChangedGuard(address guard);
    event ChangedFallbackHandler(address handler);

    function txExpiration() external view returns (uint256);
    function txNonce() external view returns (uint256);
}

pub use txExpirationCall as TxExpirationCall;

/// The EIP-1967 implementation slot: `keccak256("eip1967.proxy.implementation") - 1`.
pub const IMPLEMENTATION_SLOT: B256 =
    b256!("360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc");

/// Emitter of the `Transfer` log that EIP-7708 chains write for every movement of native value.
/// It is not a token, and counting it would fill the drain detector with ordinary payments.
const NATIVE_TRANSFER_EMITTER: Address = address!("fffffffffffffffffffffffffffffffffffffffe");

/// Reads the decoders cannot do themselves. The caller fetches them before decoding, so a
/// failed read stops the scan instead of publishing a flag with a hole in it.
#[derive(Debug, Default)]
pub struct Lookups {
    /// Unix seconds of the blocks that carry a queued Delay item.
    pub block_times: HashMap<u64, u64>,
    /// The implementation a proxy had before the block that upgraded it.
    pub previous_implementations: HashMap<(Address, u64), Address>,
    /// A Delay's `txNonce` after a block in which another module raised it.
    pub raised_tx_nonces: HashMap<(Address, u64), U256>,
}

/// Topics of the chain-wide query.
pub fn global_topics() -> Vec<B256> {
    vec![
        Upgraded::SIGNATURE_HASH,
        BeaconUpgraded::SIGNATURE_HASH,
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
        ExecutionFromModuleSuccess::SIGNATURE_HASH,
        EnabledModule::SIGNATURE_HASH,
        DisabledModule::SIGNATURE_HASH,
        OwnershipTransferred::SIGNATURE_HASH,
        AddedOwner::SIGNATURE_HASH,
        RemovedOwner::SIGNATURE_HASH,
        ChangedThreshold::SIGNATURE_HASH,
        ChangedGuard::SIGNATURE_HASH,
        ChangedFallbackHandler::SIGNATURE_HASH,
    ]
}

pub enum GlobalEvent {
    Flag(NewFlag),
    Transfer(TransferObservation),
}

fn address_from_word(word: &[u8]) -> Option<Address> {
    let (padding, address) = word.split_at_checked(12)?;
    (word.len() == 32 && padding.iter().all(|b| *b == 0)).then(|| Address::from_slice(address))
}

/// The one address argument of an event, whether it is indexed or not.
fn single_address(log: &RawLog) -> Option<Address> {
    match (log.topics.as_slice(), log.data.as_ref()) {
        ([_, topic], []) => address_from_word(topic.as_slice()),
        ([_], data) => address_from_word(data),
        _ => None,
    }
}

fn single_word(log: &RawLog) -> Option<U256> {
    match log.data.as_ref() {
        data if log.topics.len() == 1 && data.len() == 32 => Some(U256::from_be_slice(data)),
        _ => None,
    }
}

pub fn decode_global(chain_id: ChainId, log: &RawLog, lookups: &Lookups) -> Option<GlobalEvent> {
    let topic0 = *log.topics.first()?;
    let flag = |facts: FlagFacts| {
        GlobalEvent::Flag(NewFlag::new(
            chain_id,
            log.address,
            log.block_number,
            Some(log.tx_hash),
            Some(log.log_index),
            facts,
        ))
    };

    if topic0 == Upgraded::SIGNATURE_HASH {
        let event = Upgraded::decode_raw_log(log.topics.iter().copied(), &log.data).ok()?;
        let previous = lookups
            .previous_implementations
            .get(&(log.address, log.block_number))
            .copied();
        Some(flag(FlagFacts::ProxyUpgrade(UpgradeFacts {
            previous_implementation: previous,
            new_implementation: Some(event.implementation),
        })))
    } else if topic0 == BeaconUpgraded::SIGNATURE_HASH {
        BeaconUpgraded::decode_raw_log(log.topics.iter().copied(), &log.data).ok()?;
        // A beacon points at implementations; no single address describes the change.
        Some(flag(FlagFacts::ProxyUpgrade(UpgradeFacts {
            previous_implementation: None,
            new_implementation: None,
        })))
    } else if topic0 == AdminChanged::SIGNATURE_HASH {
        let event = AdminChanged::decode_raw_log(log.topics.iter().copied(), &log.data).ok()?;
        // The first assignment happens while the proxy is being deployed.
        (event.previousAdmin != Address::ZERO).then(|| {
            flag(FlagFacts::OwnershipChange(OwnerFacts {
                previous_owner: event.previousAdmin,
                new_owner: event.newAdmin,
            }))
        })
    } else if topic0 == OwnershipTransferred::SIGNATURE_HASH {
        let event =
            OwnershipTransferred::decode_raw_log(log.topics.iter().copied(), &log.data).ok()?;
        (event.previousOwner != Address::ZERO).then(|| {
            flag(FlagFacts::OwnershipChange(OwnerFacts {
                previous_owner: event.previousOwner,
                new_owner: event.newOwner,
            }))
        })
    } else if topic0 == Transfer::SIGNATURE_HASH && log.address != NATIVE_TRANSFER_EMITTER {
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultEntry {
    pub role: VaultRole,
    pub safe: Address,
    pub delay_module: Address,
}

/// Maps each watched contract to its role, the Safe that identifies the vault and its Delay.
pub type VaultIndex = HashMap<Address, VaultEntry>;

pub fn decode_vault(
    chain_id: ChainId,
    index: &VaultIndex,
    log: &RawLog,
    lookups: &Lookups,
) -> Vec<NewFlag> {
    let (
        Some(&VaultEntry {
            role,
            safe,
            delay_module,
        }),
        Some(&topic0),
    ) = (index.get(&log.address), log.topics.first())
    else {
        return Vec::new();
    };
    let flag = |facts: FlagFacts| {
        NewFlag::new(
            chain_id,
            safe,
            log.block_number,
            Some(log.tx_hash),
            Some(log.log_index),
            facts,
        )
    };
    let topics = || log.topics.iter().copied();

    match role {
        VaultRole::DelayModule => {
            let config = |change: VaultChange, value: Option<String>| {
                flag(FlagFacts::VaultConfigChange(ConfigFacts {
                    delay_module,
                    change,
                    value,
                }))
            };
            if topic0 == TransactionAdded::SIGNATURE_HASH {
                match TransactionAdded::decode_raw_log(topics(), &log.data) {
                    Ok(event) => vec![flag(FlagFacts::VaultTxQueued(QueuedFacts {
                        delay_module,
                        queue_nonce: event.queueNonce,
                        queued_at: lookups
                            .block_times
                            .get(&log.block_number)
                            .copied()
                            .unwrap_or_default(),
                        tx_hash: event.txHash,
                        to: event.to,
                        value: event.value,
                        operation: event.operation,
                    }))],
                    Err(_) => Vec::new(),
                }
            } else if topic0 == TxCooldownSet::SIGNATURE_HASH {
                single_word(log).map_or_else(Vec::new, |v| {
                    vec![config(VaultChange::DelayCooldownSet, Some(v.to_string()))]
                })
            } else if topic0 == TxNonceSet::SIGNATURE_HASH {
                single_word(log).map_or_else(Vec::new, |v| {
                    vec![config(VaultChange::DelayNonceSet, Some(v.to_string()))]
                })
            } else if topic0 == TxExpirationSet::SIGNATURE_HASH {
                let Some(expiration) = single_word(log) else {
                    return Vec::new();
                };
                let mut flags = vec![config(
                    VaultChange::DelayExpirationSet,
                    Some(expiration.to_string()),
                )];
                if expiration.is_zero() {
                    flags.push(flag(FlagFacts::VaultNoExpiry(NoExpiryFacts {
                        delay_module,
                    })));
                }
                flags
            } else if topic0 == EnabledModule::SIGNATURE_HASH {
                single_address(log).map_or_else(Vec::new, |a| {
                    vec![config(
                        VaultChange::DelayModuleEnabled,
                        Some(a.to_checksum(None)),
                    )]
                })
            } else if topic0 == DisabledModule::SIGNATURE_HASH {
                single_address(log).map_or_else(Vec::new, |a| {
                    vec![config(
                        VaultChange::DelayModuleDisabled,
                        Some(a.to_checksum(None)),
                    )]
                })
            } else if topic0 == OwnershipTransferred::SIGNATURE_HASH {
                match OwnershipTransferred::decode_raw_log(topics(), &log.data) {
                    Ok(event) => vec![config(
                        VaultChange::DelayOwnerChanged,
                        Some(event.newOwner.to_checksum(None)),
                    )],
                    Err(_) => Vec::new(),
                }
            } else {
                Vec::new()
            }
        }
        VaultRole::Safe => {
            let config = |change: VaultChange, value: Option<String>| {
                vec![flag(FlagFacts::VaultConfigChange(ConfigFacts {
                    delay_module,
                    change,
                    value,
                }))]
            };
            let address_change = |change: VaultChange| {
                single_address(log)
                    .map_or_else(Vec::new, |a| config(change, Some(a.to_checksum(None))))
            };
            if topic0 == ExecutionFromModuleSuccess::SIGNATURE_HASH {
                lookups
                    .raised_tx_nonces
                    .get(&(delay_module, log.block_number))
                    .map_or_else(Vec::new, |nonce| {
                        config(VaultChange::DelayNonceSet, Some(nonce.to_string()))
                    })
            } else if topic0 == EnabledModule::SIGNATURE_HASH {
                address_change(VaultChange::SafeModuleEnabled)
            } else if topic0 == DisabledModule::SIGNATURE_HASH {
                address_change(VaultChange::SafeModuleDisabled)
            } else if topic0 == AddedOwner::SIGNATURE_HASH {
                address_change(VaultChange::SafeOwnerAdded)
            } else if topic0 == RemovedOwner::SIGNATURE_HASH {
                address_change(VaultChange::SafeOwnerRemoved)
            } else if topic0 == ChangedGuard::SIGNATURE_HASH {
                address_change(VaultChange::SafeGuardChanged)
            } else if topic0 == ChangedFallbackHandler::SIGNATURE_HASH {
                address_change(VaultChange::SafeFallbackChanged)
            } else if topic0 == ChangedThreshold::SIGNATURE_HASH {
                single_word(log).map_or_else(Vec::new, |v| {
                    config(VaultChange::SafeThresholdChanged, Some(v.to_string()))
                })
            } else {
                Vec::new()
            }
        }
    }
}

pub fn expiration_call_data() -> alloy_primitives::Bytes {
    txExpirationCall {}.abi_encode().into()
}

pub fn tx_nonce_call_data() -> alloy_primitives::Bytes {
    txNonceCall {}.abi_encode().into()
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
    use crate::types::FlagKind;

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
            (
                SAFE,
                VaultEntry {
                    role: VaultRole::Safe,
                    safe: SAFE,
                    delay_module: MODULE,
                },
            ),
            (
                MODULE,
                VaultEntry {
                    role: VaultRole::DelayModule,
                    safe: SAFE,
                    delay_module: MODULE,
                },
            ),
        ])
    }

    fn lookups() -> Lookups {
        Lookups {
            block_times: HashMap::from([(10, 1_765_000_000)]),
            previous_implementations: HashMap::from([((CONTRACT, 10), Address::repeat_byte(0x31))]),
            raised_tx_nonces: HashMap::new(),
        }
    }

    fn vault(log: &RawLog) -> Vec<NewFlag> {
        decode_vault(CHAIN, &index(), log, &lookups())
    }

    fn config_of(flag: &NewFlag) -> (&ConfigFacts, FlagKind) {
        match &flag.facts {
            FlagFacts::VaultConfigChange(facts) => (facts, flag.kind),
            other => panic!("unexpected facts {other:?}"),
        }
    }

    #[test]
    fn upgraded_names_the_old_and_new_implementation() {
        let l = log(
            CONTRACT,
            vec![Upgraded::SIGNATURE_HASH, pad(Address::repeat_byte(9))],
            vec![],
        );
        let Some(GlobalEvent::Flag(f)) = decode_global(CHAIN, &l, &lookups()) else {
            panic!("no flag")
        };
        assert_eq!((f.address, f.kind), (CONTRACT, FlagKind::ProxyUpgrade));
        assert_eq!(f.tx_hash, Some(B256::repeat_byte(7)));
        assert_eq!(
            f.facts,
            FlagFacts::ProxyUpgrade(UpgradeFacts {
                previous_implementation: Some(Address::repeat_byte(0x31)),
                new_implementation: Some(Address::repeat_byte(9)),
            })
        );
        // No earlier implementation could be read: the fact is null, the flag still stands.
        let Some(GlobalEvent::Flag(f)) = decode_global(CHAIN, &l, &Lookups::default()) else {
            panic!("no flag")
        };
        assert!(matches!(
            f.facts,
            FlagFacts::ProxyUpgrade(UpgradeFacts {
                previous_implementation: None,
                ..
            })
        ));
    }

    #[test]
    fn a_beacon_upgrade_is_a_proxy_upgrade_without_addresses() {
        let l = log(
            CONTRACT,
            vec![BeaconUpgraded::SIGNATURE_HASH, pad(Address::repeat_byte(9))],
            vec![],
        );
        let Some(GlobalEvent::Flag(f)) = decode_global(CHAIN, &l, &lookups()) else {
            panic!("no flag")
        };
        assert_eq!(f.kind, FlagKind::ProxyUpgrade);
        assert_eq!(
            f.facts,
            FlagFacts::ProxyUpgrade(UpgradeFacts {
                previous_implementation: None,
                new_implementation: None
            })
        );
    }

    #[test]
    fn admin_change_flags_unless_it_is_the_first_assignment() {
        let changed = (Address::repeat_byte(1), Address::repeat_byte(2)).abi_encode_params();
        let first = (Address::ZERO, Address::repeat_byte(2)).abi_encode_params();
        let l = log(CONTRACT, vec![AdminChanged::SIGNATURE_HASH], changed);
        let Some(GlobalEvent::Flag(f)) = decode_global(CHAIN, &l, &lookups()) else {
            panic!("no flag")
        };
        assert_eq!(f.kind, FlagKind::OwnershipChange);
        assert_eq!(
            f.facts,
            FlagFacts::OwnershipChange(OwnerFacts {
                previous_owner: Address::repeat_byte(1),
                new_owner: Address::repeat_byte(2)
            })
        );
        let l = log(CONTRACT, vec![AdminChanged::SIGNATURE_HASH], first);
        assert!(decode_global(CHAIN, &l, &lookups()).is_none());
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
        let Some(GlobalEvent::Flag(f)) = decode_global(CHAIN, &l, &lookups()) else {
            panic!("no flag")
        };
        assert_eq!(
            f.facts,
            FlagFacts::OwnershipChange(OwnerFacts {
                previous_owner: Address::repeat_byte(1),
                new_owner: Address::repeat_byte(2)
            })
        );
        let initial = log(CONTRACT, topics(Address::ZERO), vec![]);
        assert!(decode_global(CHAIN, &initial, &lookups()).is_none());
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
        let Some(GlobalEvent::Transfer(t)) = decode_global(CHAIN, &erc20, &lookups()) else {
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
        assert!(decode_global(CHAIN, &erc721, &lookups()).is_none());
    }

    #[test]
    fn native_value_logs_are_not_token_transfers() {
        let l = log(
            address!("fffffffffffffffffffffffffffffffffffffffe"),
            vec![
                Transfer::SIGNATURE_HASH,
                pad(Address::repeat_byte(1)),
                pad(Address::repeat_byte(2)),
            ],
            U256::from(5).abi_encode(),
        );
        assert!(decode_global(CHAIN, &l, &lookups()).is_none());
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
        assert!(decode_global(CHAIN, &l, &lookups()).is_none());
    }

    #[test]
    fn a_queued_item_carries_what_the_app_needs_to_find_it() {
        let queued = log(
            MODULE,
            vec![
                TransactionAdded::SIGNATURE_HASH,
                U256::from(7).into(),
                B256::repeat_byte(4),
            ],
            TransactionAdded {
                queueNonce: U256::from(7),
                txHash: B256::repeat_byte(4),
                to: Address::repeat_byte(5),
                value: U256::from(2),
                data: Bytes::new(),
                operation: 1,
            }
            .encode_data(),
        );
        let flags = vault(&queued);
        assert_eq!(flags.len(), 1);
        assert_eq!(
            (flags[0].address, flags[0].kind),
            (SAFE, FlagKind::VaultTxQueued)
        );
        assert_eq!(
            flags[0].facts,
            FlagFacts::VaultTxQueued(QueuedFacts {
                delay_module: MODULE,
                queue_nonce: U256::from(7),
                queued_at: 1_765_000_000,
                tx_hash: B256::repeat_byte(4),
                to: Address::repeat_byte(5),
                value: U256::from(2),
                operation: 1,
            })
        );
    }

    #[test]
    fn every_delay_setting_is_a_config_change_on_the_safe() {
        let cases = [
            (TxCooldownSet::SIGNATURE_HASH, VaultChange::DelayCooldownSet),
            (
                TxExpirationSet::SIGNATURE_HASH,
                VaultChange::DelayExpirationSet,
            ),
            (TxNonceSet::SIGNATURE_HASH, VaultChange::DelayNonceSet),
        ];
        for (topic, change) in cases {
            let l = log(MODULE, vec![topic], U256::from(60).abi_encode());
            let flags = vault(&l);
            assert_eq!(flags.len(), 1);
            let (facts, kind) = config_of(&flags[0]);
            assert_eq!(kind, FlagKind::VaultConfigChange);
            assert_eq!(flags[0].address, SAFE);
            assert_eq!(
                (facts.delay_module, facts.change, facts.value.as_deref()),
                (MODULE, change, Some("60"))
            );
        }
    }

    #[test]
    fn zero_expiration_adds_a_no_expiry_flag() {
        let zero = log(
            MODULE,
            vec![TxExpirationSet::SIGNATURE_HASH],
            U256::ZERO.abi_encode(),
        );
        let kinds: Vec<_> = vault(&zero).iter().map(|f| f.kind).collect();
        assert_eq!(
            kinds,
            vec![FlagKind::VaultConfigChange, FlagKind::VaultNoExpiry]
        );
        let set = log(
            MODULE,
            vec![TxExpirationSet::SIGNATURE_HASH],
            U256::from(86_400).abi_encode(),
        );
        assert_eq!(vault(&set).len(), 1);
    }

    #[test]
    fn module_changes_on_both_contracts_are_told_apart() {
        let enabled =
            |emitter, topics: Vec<B256>, data: Vec<u8>| vault(&log(emitter, topics, data));
        let data = Address::repeat_byte(8).abi_encode();
        let module = Address::repeat_byte(8);

        // Safe 1.4.1 indexes the module; the Zodiac modifier does not.
        let from_safe = enabled(
            SAFE,
            vec![EnabledModule::SIGNATURE_HASH, pad(module)],
            vec![],
        );
        assert_eq!(
            config_of(&from_safe[0]).0.change,
            VaultChange::SafeModuleEnabled
        );
        let from_delay = enabled(MODULE, vec![EnabledModule::SIGNATURE_HASH], data.clone());
        assert_eq!(
            config_of(&from_delay[0]).0.change,
            VaultChange::DelayModuleEnabled
        );
        let disabled = enabled(SAFE, vec![DisabledModule::SIGNATURE_HASH], data.clone());
        assert_eq!(
            config_of(&disabled[0]).0.change,
            VaultChange::SafeModuleDisabled
        );
        let disabled = enabled(MODULE, vec![DisabledModule::SIGNATURE_HASH], data.clone());
        assert_eq!(
            config_of(&disabled[0]).0.change,
            VaultChange::DelayModuleDisabled
        );
        let stranger = enabled(CONTRACT, vec![EnabledModule::SIGNATURE_HASH], data);
        assert!(stranger.is_empty());
    }

    #[test]
    fn safe_owner_threshold_guard_and_handler_changes_are_flagged() {
        let who = Address::repeat_byte(8);
        let indexed = |topic: B256| vault(&log(SAFE, vec![topic, pad(who)], vec![]));
        let cases = [
            (AddedOwner::SIGNATURE_HASH, VaultChange::SafeOwnerAdded),
            (RemovedOwner::SIGNATURE_HASH, VaultChange::SafeOwnerRemoved),
            (ChangedGuard::SIGNATURE_HASH, VaultChange::SafeGuardChanged),
            (
                ChangedFallbackHandler::SIGNATURE_HASH,
                VaultChange::SafeFallbackChanged,
            ),
        ];
        for (topic, change) in cases {
            let flags = indexed(topic);
            assert_eq!(flags.len(), 1, "{change:?}");
            let (facts, _) = config_of(&flags[0]);
            assert_eq!(facts.change, change);
            assert_eq!(facts.value, Some(who.to_checksum(None)));
            assert_eq!(facts.delay_module, MODULE);
        }
        let threshold = vault(&log(
            SAFE,
            vec![ChangedThreshold::SIGNATURE_HASH],
            U256::from(1).abi_encode(),
        ));
        let (facts, _) = config_of(&threshold[0]);
        assert_eq!(
            (facts.change, facts.value.as_deref()),
            (VaultChange::SafeThresholdChanged, Some("1"))
        );
    }

    #[test]
    fn a_new_delay_owner_is_a_config_change() {
        let l = log(
            MODULE,
            vec![
                OwnershipTransferred::SIGNATURE_HASH,
                pad(Address::repeat_byte(1)),
                pad(Address::repeat_byte(2)),
            ],
            vec![],
        );
        let flags = vault(&l);
        let (facts, _) = config_of(&flags[0]);
        assert_eq!(facts.change, VaultChange::DelayOwnerChanged);
        assert_eq!(facts.value, Some(Address::repeat_byte(2).to_checksum(None)));
    }

    #[test]
    fn address_events_with_dirty_padding_are_dropped() {
        let mut dirty = pad(Address::repeat_byte(8));
        dirty.0[0] = 1;
        let l = log(SAFE, vec![AddedOwner::SIGNATURE_HASH, dirty], vec![]);
        assert!(vault(&l).is_empty());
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

    #[test]
    fn the_implementation_slot_is_the_eip_1967_constant() {
        use alloy_primitives::keccak256;
        let derived =
            U256::from_be_bytes(keccak256("eip1967.proxy.implementation").0) - U256::from(1);
        assert_eq!(IMPLEMENTATION_SLOT, B256::from(derived));
    }
}
