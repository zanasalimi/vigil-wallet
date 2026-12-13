use alloy_primitives::{Address, B256, Bytes};
use serde::{Deserialize, Serialize};

use crate::facts::FlagFacts;

pub type ChainId = u64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Caution,
    Red,
}

impl Severity {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Caution => "caution",
            Self::Red => "red",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FlagKind {
    ProxyUpgrade,
    OwnershipChange,
    TransferBurst,
    HackedList,
    VaultTxQueued,
    VaultConfigChange,
    /// A watched Delay module whose `txExpiration` is zero, so queued transactions never expire.
    VaultNoExpiry,
}

impl FlagKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ProxyUpgrade => "proxy_upgrade",
            Self::OwnershipChange => "ownership_change",
            Self::TransferBurst => "transfer_burst",
            Self::HackedList => "hacked_list",
            Self::VaultTxQueued => "vault_tx_queued",
            Self::VaultConfigChange => "vault_config_change",
            Self::VaultNoExpiry => "vault_no_expiry",
        }
    }

    pub fn severity(self) -> Severity {
        match self {
            Self::ProxyUpgrade | Self::OwnershipChange => Severity::Caution,
            Self::TransferBurst
            | Self::HackedList
            | Self::VaultTxQueued
            | Self::VaultConfigChange
            | Self::VaultNoExpiry => Severity::Red,
        }
    }
}

/// One flag per contract and kind per hour, for the kinds `NewFlag::hourly_limited` names.
pub const HOURLY_SECS: u64 = 3_600;

pub type DedupKey = (ChainId, Address, FlagKind, Option<B256>, Option<u64>);

/// A flag before the store assigns its sequence number.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NewFlag {
    pub chain_id: ChainId,
    pub address: Address,
    pub kind: FlagKind,
    pub block_number: u64,
    pub tx_hash: Option<B256>,
    pub log_index: Option<u64>,
    pub facts: FlagFacts,
}

impl NewFlag {
    /// The kind follows from the facts, so the two cannot disagree.
    pub fn new(
        chain_id: ChainId,
        address: Address,
        block_number: u64,
        tx_hash: Option<B256>,
        log_index: Option<u64>,
        facts: FlagFacts,
    ) -> Self {
        Self {
            chain_id,
            address,
            kind: facts.kind(),
            block_number,
            tx_hash,
            log_index,
            facts,
        }
    }

    /// Kinds that describe a state a contract stays in, so one flag per hour says it. A queued
    /// vault item, a transfer burst and a vault configuration change are events of their own and
    /// are never merged: a harmless change must not hide a malicious one that follows it.
    pub fn hourly_limited(&self) -> bool {
        matches!(
            self.kind,
            FlagKind::ProxyUpgrade | FlagKind::OwnershipChange | FlagKind::VaultNoExpiry
        )
    }

    pub fn severity(&self) -> Severity {
        self.kind.severity()
    }

    /// Two flags with the same key describe the same on-chain fact.
    pub fn dedup_key(&self) -> DedupKey {
        (
            self.chain_id,
            self.address,
            self.kind,
            self.tx_hash,
            self.log_index,
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Flag {
    /// Monotonic sequence number; the feed cursor.
    pub id: u64,
    #[serde(flatten)]
    pub flag: NewFlag,
    pub severity: Severity,
    /// Unix seconds.
    pub published_at: u64,
}

/// Last block fully processed on a chain, with its hash so a reorg can be noticed on resume.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Cursor {
    pub block_number: u64,
    pub block_hash: B256,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultWatch {
    pub chain_id: ChainId,
    pub safe: Address,
    pub delay_module: Address,
    /// Unix seconds; the entry is ignored from this instant on.
    pub expires_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RawLog {
    pub address: Address,
    pub topics: Vec<B256>,
    pub data: Bytes,
    pub block_number: u64,
    pub tx_hash: B256,
    pub log_index: u64,
}
