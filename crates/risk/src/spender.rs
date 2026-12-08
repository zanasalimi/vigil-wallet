//! How much to trust one address with an approval, for the address lookup and the approvals
//! list. The rules are the ones that score a transaction; this only asks them the question
//! for an address that has not been asked about yet.

use alloy_primitives::{Address, U256};

use crate::facts::{ContractFacts, Facts};
use crate::model::{Action, Effects, Grant, GrantKind, RiskInput, Simulation};
use crate::reason::Verdict;
use crate::rules::assess;

/// The verdict for `spender` holding a small, exact allowance: unlimited-amount findings are
/// left out because they belong to a particular approval, not to the address.
#[must_use]
pub fn assess_spender(chain_id: u64, now: u64, spender: Address, facts: ContractFacts) -> Verdict {
    let mut known = Facts::default();
    known.insert(spender, facts);
    assess(&RiskInput {
        chain_id,
        now,
        actions: vec![Action::Grant(Grant {
            // Only the address is being judged, so the token is a placeholder the verdict's
            // codes never mention.
            token: Address::ZERO,
            spender,
            amount: U256::ONE,
            kind: GrantKind::Allowance,
        })],
        simulation: Simulation::Succeeded(Effects::default()),
        origin: None,
        facts: known,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::facts::{
        AccountKind, EnvOpcode, HackFlag, HackFlagKind, HackFlagSeverity, Verification,
    };
    use crate::reason::{Level, ReasonCode};
    use crate::rules::ESTABLISHED_CONTRACT_SECS;

    const NOW: u64 = 1_800_000_000;
    const SPENDER: Address = Address::repeat_byte(0xBB);

    fn established() -> ContractFacts {
        ContractFacts {
            kind: AccountKind::Contract,
            age_secs: Some(2 * ESTABLISHED_CONTRACT_SECS),
            verification: Verification::Verified,
            ..ContractFacts::unknown()
        }
    }

    /// Codes other than the placeholder grant's own `verdict_unavailable` from the stand-in
    /// simulation.
    fn codes(facts: ContractFacts) -> (Level, Vec<ReasonCode>) {
        let verdict = assess_spender(1, NOW, SPENDER, facts);
        let codes = verdict.reasons.iter().map(|r| r.code).collect();
        (verdict.level, codes)
    }

    #[test]
    fn an_old_verified_contract_is_safe() {
        assert_eq!(codes(established()), (Level::Safe, vec![]));
    }

    #[test]
    fn a_wallet_is_red_and_a_listed_address_is_red() {
        let wallet = ContractFacts {
            kind: AccountKind::Eoa,
            ..ContractFacts::unknown()
        };
        assert_eq!(
            codes(wallet),
            (Level::Danger, vec![ReasonCode::SpenderIsEoa])
        );
        let listed = ContractFacts {
            phishing_listed: true,
            ..established()
        };
        assert_eq!(
            codes(listed),
            (Level::Danger, vec![ReasonCode::PhishingAddress])
        );
    }

    #[test]
    fn what_is_not_known_is_a_caution_never_safe() {
        let (level, found) = codes(ContractFacts::unknown());
        assert_eq!(
            (level, found),
            (Level::Caution, vec![ReasonCode::SpenderUnknown])
        );
        let unread = ContractFacts {
            age_secs: None,
            verification: Verification::Unknown,
            ..established()
        };
        let (level, found) = codes(unread);
        assert_eq!(level, Level::Caution);
        assert!(found.contains(&ReasonCode::RiskIncomplete));
    }

    #[test]
    fn young_unverified_upgradeable_and_flagged_each_say_so() {
        let young = ContractFacts {
            age_secs: Some(3600),
            ..established()
        };
        assert_eq!(
            codes(young),
            (Level::Caution, vec![ReasonCode::SpenderYoung])
        );
        let unverified = ContractFacts {
            verification: Verification::Unverified,
            ..established()
        };
        assert_eq!(
            codes(unverified),
            (Level::Caution, vec![ReasonCode::UnverifiedContract])
        );
        let upgradeable = ContractFacts {
            upgradeable: true,
            env_on_value_path: vec![EnvOpcode::Timestamp],
            ..established()
        };
        assert_eq!(
            codes(upgradeable),
            (
                Level::Caution,
                vec![
                    ReasonCode::EnvOpcodeOnValuePath,
                    ReasonCode::UpgradeableContract
                ]
            )
        );
        let flagged = ContractFacts {
            flags: vec![HackFlag {
                kind: HackFlagKind::ProxyUpgrade,
                severity: HackFlagSeverity::Caution,
            }],
            ..established()
        };
        assert_eq!(
            codes(flagged),
            (Level::Caution, vec![ReasonCode::HackFlagCaution])
        );
    }
}
