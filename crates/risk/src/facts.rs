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
    GasLimit,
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

/// What was learned about one address, before any judgement about it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Observed {
    pub kind: AccountKind,
    /// Unix seconds of the block the contract first appeared in; `None` if not found.
    pub first_seen_at: Option<u64>,
    pub verification: Verification,
    pub phishing_listed: bool,
    /// The reviewed token list's entry for this address.
    pub token: Option<TokenMeta>,
    /// The EIP-1967 implementation slot holds an address.
    pub upgradeable: bool,
    /// Environment opcodes the contract executed on a path that moves value.
    pub env_on_value_path: Vec<EnvOpcode>,
    pub flags: Vec<HackFlag>,
}

impl Observed {
    /// Nothing learned yet; callers set what they have.
    #[must_use]
    pub fn nothing() -> Self {
        Self {
            kind: AccountKind::Unknown,
            first_seen_at: None,
            verification: Verification::Unknown,
            phishing_listed: false,
            token: None,
            upgradeable: false,
            env_on_value_path: Vec::new(),
            flags: Vec::new(),
        }
    }
}

/// Turns observations into the facts the rules read.
///
/// Two observations are dropped where they would only add noise for a contract Vigil can
/// already vouch for: a listed token is a reviewed proxy whose upgrade the shared alert feed
/// watches, and a verified contract older than the young threshold reads the clock for
/// ordinary things such as swap deadlines.
#[must_use]
pub fn contract_facts(observed: Observed, now: u64) -> ContractFacts {
    let age_secs = observed
        .first_seen_at
        .filter(|_| observed.kind == AccountKind::Contract)
        .map(|seen| now.saturating_sub(seen));
    let on_token_list = observed.token.is_some();
    let established = observed.verification == Verification::Verified
        && age_secs.is_some_and(|age| age >= crate::rules::YOUNG_CONTRACT_SECS);
    ContractFacts {
        kind: observed.kind,
        age_secs,
        verification: observed.verification,
        phishing_listed: observed.phishing_listed,
        on_token_list,
        token: observed.token,
        upgradeable: observed.upgradeable && !on_token_list,
        env_on_value_path: if established {
            Vec::new()
        } else {
            observed.env_on_value_path
        },
        flags: observed.flags,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::YOUNG_CONTRACT_SECS;

    const NOW: u64 = 1_800_000_000;

    fn contract() -> Observed {
        Observed {
            kind: AccountKind::Contract,
            first_seen_at: Some(NOW - 2 * YOUNG_CONTRACT_SECS),
            verification: Verification::Verified,
            ..Observed::nothing()
        }
    }

    #[test]
    fn age_is_counted_from_the_first_seen_block_and_never_negative() {
        let facts = contract_facts(contract(), NOW);
        assert_eq!(facts.age_secs, Some(2 * YOUNG_CONTRACT_SECS));
        let skewed = Observed {
            first_seen_at: Some(NOW + 60),
            ..contract()
        };
        assert_eq!(contract_facts(skewed, NOW).age_secs, Some(0));
    }

    #[test]
    fn a_wallet_has_no_age_and_an_unfound_contract_has_an_unknown_one() {
        let wallet = Observed {
            kind: AccountKind::Eoa,
            first_seen_at: Some(NOW - 5),
            ..Observed::nothing()
        };
        assert_eq!(contract_facts(wallet, NOW).age_secs, None);
        let lost = Observed {
            first_seen_at: None,
            ..contract()
        };
        assert_eq!(contract_facts(lost, NOW).age_secs, None);
    }

    #[test]
    fn a_listed_token_is_not_called_upgradeable() {
        let token = Observed {
            upgradeable: true,
            token: Some(TokenMeta {
                symbol: "USDC".into(),
                decimals: 6,
            }),
            ..contract()
        };
        let facts = contract_facts(token, NOW);
        assert!(facts.on_token_list && !facts.upgradeable);
        let unlisted = Observed {
            upgradeable: true,
            ..contract()
        };
        assert!(contract_facts(unlisted, NOW).upgradeable);
    }

    #[test]
    fn clock_reads_of_an_established_contract_are_dropped_and_any_other_kept() {
        let reads = vec![EnvOpcode::Timestamp];
        let established = Observed {
            env_on_value_path: reads.clone(),
            ..contract()
        };
        assert!(
            contract_facts(established, NOW)
                .env_on_value_path
                .is_empty()
        );
        for weaker in [
            Observed {
                verification: Verification::Unverified,
                ..contract()
            },
            Observed {
                verification: Verification::Unknown,
                ..contract()
            },
            Observed {
                first_seen_at: Some(NOW - 60),
                ..contract()
            },
            Observed {
                first_seen_at: None,
                ..contract()
            },
        ] {
            let facts = contract_facts(
                Observed {
                    env_on_value_path: reads.clone(),
                    ..weaker
                },
                NOW,
            );
            assert_eq!(facts.env_on_value_path, reads);
        }
    }
}
