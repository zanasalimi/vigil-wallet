//! The public facts a flag carries beyond its kind and subject.
//!
//! Facts are advisory: the app reads the chain before it shows a number or a vault state, and
//! it never displays text from the feed. Every address is EIP-55 and every amount a decimal
//! string, so no value passes through a float.

use alloy_primitives::{Address, B256, U256};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use thiserror::Error;

use crate::types::FlagKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum FactsError {
    #[error("the facts do not match the flag kind")]
    Malformed,
}

mod checksummed {
    use super::{Address, Deserialize, Deserializer, Serializer};
    use std::str::FromStr;

    pub fn serialize<S: Serializer>(address: &Address, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&address.to_checksum(None))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Address, D::Error> {
        let text = String::deserialize(d)?;
        Address::from_str(&text).map_err(serde::de::Error::custom)
    }
}

mod checksummed_option {
    use super::{Address, Deserialize, Deserializer, Serializer};
    use std::str::FromStr;

    pub fn serialize<S: Serializer>(address: &Option<Address>, s: S) -> Result<S::Ok, S::Error> {
        match address {
            Some(address) => s.serialize_str(&address.to_checksum(None)),
            None => s.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Address>, D::Error> {
        Option::<String>::deserialize(d)?
            .map(|text| Address::from_str(&text).map_err(serde::de::Error::custom))
            .transpose()
    }
}

mod decimal_u256 {
    use super::{Deserialize, Deserializer, Serializer, U256};

    pub fn serialize<S: Serializer>(value: &U256, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(value)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<U256, D::Error> {
        let text = String::deserialize(d)?;
        U256::from_str_radix(&text, 10).map_err(serde::de::Error::custom)
    }
}

mod decimal_u64 {
    use super::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(value: &u64, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(value)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
        let text = String::deserialize(d)?;
        text.parse().map_err(serde::de::Error::custom)
    }
}

mod lower_hex_hash {
    use super::{B256, Deserialize, Deserializer, Serializer};
    use std::str::FromStr;

    /// Without the `0x` prefix, as the queue endpoint spells the same hash.
    pub fn serialize<S: Serializer>(hash: &B256, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(&alloy_primitives::hex::encode(hash))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<B256, D::Error> {
        let text = String::deserialize(d)?;
        B256::from_str(&text).map_err(serde::de::Error::custom)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HackedListFacts {
    /// Entry id in the reviewed list: at most 64 characters of `[a-z0-9-]`.
    pub reference: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BurstFacts {
    pub victims: u32,
    pub window_seconds: u64,
    pub recipients: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpgradeFacts {
    #[serde(with = "checksummed_option")]
    pub previous_implementation: Option<Address>,
    #[serde(with = "checksummed_option")]
    pub new_implementation: Option<Address>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OwnerFacts {
    #[serde(with = "checksummed")]
    pub previous_owner: Address,
    #[serde(with = "checksummed")]
    pub new_owner: Address,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QueuedFacts {
    #[serde(with = "checksummed")]
    pub delay_module: Address,
    #[serde(with = "decimal_u256")]
    pub queue_nonce: U256,
    /// Unix seconds of the block that queued the item.
    #[serde(with = "decimal_u64")]
    pub queued_at: u64,
    /// The Delay's stored hash for the item, not the transaction's.
    #[serde(with = "lower_hex_hash")]
    pub tx_hash: B256,
    #[serde(with = "checksummed")]
    pub to: Address,
    #[serde(with = "decimal_u256")]
    pub value: U256,
    pub operation: u8,
}

/// What changed on a vault. The wire names are fixed by the contract.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VaultChange {
    DelayCooldownSet,
    DelayExpirationSet,
    DelayNonceSet,
    DelayModuleEnabled,
    DelayModuleDisabled,
    DelayOwnerChanged,
    SafeOwnerAdded,
    SafeOwnerRemoved,
    SafeThresholdChanged,
    SafeModuleEnabled,
    SafeModuleDisabled,
    SafeGuardChanged,
    SafeFallbackChanged,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConfigFacts {
    #[serde(with = "checksummed")]
    pub delay_module: Address,
    pub change: VaultChange,
    /// The new value as text: seconds, a nonce, a threshold or an address. `None` when the
    /// event carries none.
    pub value: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoExpiryFacts {
    #[serde(with = "checksummed")]
    pub delay_module: Address,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum FlagFacts {
    HackedList(HackedListFacts),
    TransferBurst(BurstFacts),
    ProxyUpgrade(UpgradeFacts),
    OwnershipChange(OwnerFacts),
    VaultTxQueued(QueuedFacts),
    VaultConfigChange(ConfigFacts),
    VaultNoExpiry(NoExpiryFacts),
}

impl FlagFacts {
    pub fn kind(&self) -> FlagKind {
        match self {
            Self::HackedList(_) => FlagKind::HackedList,
            Self::TransferBurst(_) => FlagKind::TransferBurst,
            Self::ProxyUpgrade(_) => FlagKind::ProxyUpgrade,
            Self::OwnershipChange(_) => FlagKind::OwnershipChange,
            Self::VaultTxQueued(_) => FlagKind::VaultTxQueued,
            Self::VaultConfigChange(_) => FlagKind::VaultConfigChange,
            Self::VaultNoExpiry(_) => FlagKind::VaultNoExpiry,
        }
    }

    pub fn to_json(&self) -> Result<String, FactsError> {
        serde_json::to_string(self).map_err(|_| FactsError::Malformed)
    }

    /// Reads facts stored for `kind`. Facts of another shape are refused, so a row whose facts
    /// disagree with its kind never reaches the feed.
    pub fn from_json(kind: FlagKind, json: &str) -> Result<Self, FactsError> {
        fn parse<T: for<'de> Deserialize<'de>>(json: &str) -> Result<T, FactsError> {
            serde_json::from_str(json).map_err(|_| FactsError::Malformed)
        }
        Ok(match kind {
            FlagKind::HackedList => Self::HackedList(parse(json)?),
            FlagKind::TransferBurst => Self::TransferBurst(parse(json)?),
            FlagKind::ProxyUpgrade => Self::ProxyUpgrade(parse(json)?),
            FlagKind::OwnershipChange => Self::OwnershipChange(parse(json)?),
            FlagKind::VaultTxQueued => Self::VaultTxQueued(parse(json)?),
            FlagKind::VaultConfigChange => Self::VaultConfigChange(parse(json)?),
            FlagKind::VaultNoExpiry => Self::VaultNoExpiry(parse(json)?),
        })
    }
}

#[cfg(test)]
mod tests {
    use alloy_primitives::address;

    use super::*;

    const A: Address = address!("52908400098527886E0F7030069857D2E4169EE7");

    fn round_trip(facts: &FlagFacts) -> FlagFacts {
        FlagFacts::from_json(facts.kind(), &facts.to_json().unwrap()).unwrap()
    }

    #[test]
    fn burst_facts_are_json_numbers() {
        let facts = FlagFacts::TransferBurst(BurstFacts {
            victims: 31,
            window_seconds: 240,
            recipients: 2,
        });
        assert_eq!(
            facts.to_json().unwrap(),
            r#"{"victims":31,"window_seconds":240,"recipients":2}"#
        );
        assert_eq!(round_trip(&facts), facts);
    }

    #[test]
    fn upgrade_facts_use_checksummed_addresses_and_null() {
        let facts = FlagFacts::ProxyUpgrade(UpgradeFacts {
            previous_implementation: None,
            new_implementation: Some(A),
        });
        assert_eq!(
            facts.to_json().unwrap(),
            r#"{"previous_implementation":null,"new_implementation":"0x52908400098527886E0F7030069857D2E4169EE7"}"#
        );
        assert_eq!(round_trip(&facts), facts);
    }

    #[test]
    fn queued_facts_spell_amounts_and_times_as_strings() {
        let facts = FlagFacts::VaultTxQueued(QueuedFacts {
            delay_module: A,
            queue_nonce: U256::from(7),
            queued_at: 1_765_000_000,
            tx_hash: B256::repeat_byte(0x9c),
            to: A,
            value: U256::from(2_000_000_000_000_000_000_u64),
            operation: 0,
        });
        let json = facts.to_json().unwrap();
        assert!(json.contains(r#""queue_nonce":"7""#));
        assert!(json.contains(r#""queued_at":"1765000000""#));
        assert!(json.contains(r#""value":"2000000000000000000""#));
        assert!(json.contains(&format!(r#""tx_hash":"{}""#, "9c".repeat(32))));
        assert!(json.contains(r#""operation":0"#));
        assert_eq!(round_trip(&facts), facts);
    }

    #[test]
    fn config_changes_use_the_contracts_names() {
        let facts = FlagFacts::VaultConfigChange(ConfigFacts {
            delay_module: A,
            change: VaultChange::SafeThresholdChanged,
            value: Some("1".to_owned()),
        });
        assert!(
            facts
                .to_json()
                .unwrap()
                .contains(r#""change":"safe_threshold_changed""#)
        );
        assert_eq!(round_trip(&facts), facts);
    }

    #[test]
    fn facts_of_another_kind_are_refused() {
        let burst = r#"{"victims":1,"window_seconds":1,"recipients":1}"#;
        assert_eq!(
            FlagFacts::from_json(FlagKind::HackedList, burst),
            Err(FactsError::Malformed)
        );
        assert_eq!(
            FlagFacts::from_json(FlagKind::TransferBurst, r#"{"reference":"x"}"#),
            Err(FactsError::Malformed)
        );
    }
}
