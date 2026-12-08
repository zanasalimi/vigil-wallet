//! What is known about the addresses a request touches.
//!
//! An address with no entry is treated as unknown, never as safe.

use std::collections::BTreeMap;

use alloy_primitives::Address;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AccountKind {
    Eoa,
    Contract,
    /// Code lookup failed.
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verification {
    Verified,
    Unverified,
    /// The source-verification service did not answer.
    Unknown,
}

/// Opcodes whose result depends on the block or transaction environment and can be used to
/// behave differently in simulation than on-chain.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum EnvOpcode {
    Timestamp,
    Number,
    Coinbase,
    Prevrandao,
    BaseFee,
    GasLeft,
    Origin,
    SelfBalance,
    BlockHash,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HackFlagKind {
    ProxyUpgrade,
    OwnershipChange,
    TransferBurst,
    HackedList,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HackFlagSeverity {
    Caution,
    Red,
}

/// An entry of the global flag feed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HackFlag {
    pub kind: HackFlagKind,
    pub severity: HackFlagSeverity,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TokenMeta {
    pub symbol: String,
    pub decimals: u8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContractFacts {
    pub kind: AccountKind,
    /// Seconds since the first transaction or deployment; `None` if not known.
    pub age_secs: Option<u64>,
    pub verification: Verification,
    pub phishing_listed: bool,
    pub on_token_list: bool,
    pub token: Option<TokenMeta>,
    pub upgradeable: bool,
    /// Environment opcodes read on a path that decides where value goes.
    pub env_on_value_path: Vec<EnvOpcode>,
    pub flags: Vec<HackFlag>,
}

impl ContractFacts {
    /// A contract nothing is known about yet; callers set what they have learned.
    #[must_use]
    pub fn unknown() -> Self {
        Self {
            kind: AccountKind::Unknown,
            age_secs: None,
            verification: Verification::Unknown,
            phishing_listed: false,
            on_token_list: false,
            token: None,
            upgradeable: false,
            env_on_value_path: Vec::new(),
            flags: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Facts {
    entries: BTreeMap<Address, ContractFacts>,
}

impl Facts {
    pub fn insert(&mut self, address: Address, facts: ContractFacts) {
        self.entries.insert(address, facts);
    }

    #[must_use]
    pub fn get(&self, address: &Address) -> Option<&ContractFacts> {
        self.entries.get(address)
    }

    /// Entries in address order, so output does not depend on insertion order.
    pub fn iter(&self) -> impl Iterator<Item = (&Address, &ContractFacts)> {
        self.entries.iter()
    }
}
