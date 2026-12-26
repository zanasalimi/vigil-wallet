//! The rule table. Each rule looks at one aspect of the request and returns findings; the
//! engine orders them and takes the highest level. Unknown facts never lower a level.

use std::cmp::Reverse;
use std::collections::BTreeMap;

use alloy_primitives::{Address, U256};

use crate::facts::{AccountKind, EnvOpcode, Facts, HackFlagKind, HackFlagSeverity, Verification};
use crate::model::{Action, Asset, Direction, Grant, GrantKind, RiskInput, Simulation};
use crate::reason::{Level, Reason, ReasonCode, Verdict};
use crate::text;

/// A contract younger than this has no track record.
pub const YOUNG_CONTRACT_SECS: u64 = 7 * 24 * 60 * 60;
/// A contract must be at least this old (30 days) to be counted as having a track record.
pub const ESTABLISHED_CONTRACT_SECS: u64 = 30 * 24 * 60 * 60;
/// A permit valid for more than this (30 days) is a standing offer to an attacker.
pub const FAR_EXPIRY_SECS: u64 = 2_592_000;
const DAY_SECS: u64 = 24 * 60 * 60;

struct Finding {
    code: ReasonCode,
    text: String,
}

struct Context<'a> {
    input: &'a RiskInput,
    /// Decoded grants first, then grants only seen in simulation.
    grants: Vec<Grant>,
}

type Rule = fn(&Context<'_>, &mut Vec<Finding>);

/// Adding a rule means adding a `ReasonCode`, a function and a line here.
const RULES: &[Rule] = &[
    phishing_domain,
    phishing_address,
    hack_flag_red,
    delegation_unknown,
    spender_is_eoa,
    far_expiry,
    simulation_reverted,
    simulation_failed,
    verdict_unavailable,
    env_opcode_on_value_path,
    unknown_token_outflow,
    spender_unknown,
    unverified_contract,
    spender_young,
    unlimited_approval,
    upgradeable_contract,
    risk_incomplete,
    hack_flag_caution,
];

/// Scores a request. Pure and deterministic for a given input.
#[must_use]
pub fn assess(input: &RiskInput) -> Verdict {
    let ctx = Context {
        input,
        grants: merged_grants(input),
    };
    let mut findings = Vec::new();
    for rule in RULES {
        rule(&ctx, &mut findings);
    }
    // Stable sort keeps discovery order among equal codes.
    let escalated = unlimited_to_risky_spender(&findings);
    let level_of = |code: ReasonCode| {
        if escalated && code == ReasonCode::UnlimitedApproval {
            Level::Danger
        } else {
            code.level()
        }
    };
    findings.sort_by_key(|f| (Reverse(level_of(f.code)), f.code));
    let reasons: Vec<Reason> = findings
        .into_iter()
        .map(|f| Reason {
            code: f.code,
            level: level_of(f.code),
            text: f.text,
        })
        .collect();
    let level = reasons.iter().map(|r| r.level).max().unwrap_or(Level::Safe);
    Verdict { level, reasons }
}

/// An unlimited approval is only a caution for a spender Vigil can vouch for. Beside a spender
/// that is unknown, young or unverified it becomes a danger.
fn unlimited_to_risky_spender(findings: &[Finding]) -> bool {
    let has = |wanted: &[ReasonCode]| findings.iter().any(|f| wanted.contains(&f.code));
    has(&[ReasonCode::UnlimitedApproval])
        && has(&[
            ReasonCode::SpenderUnknown,
            ReasonCode::SpenderYoung,
            ReasonCode::UnverifiedContract,
        ])
}

fn merged_grants(input: &RiskInput) -> Vec<Grant> {
    let mut grants: Vec<Grant> = input
        .actions
        .iter()
        .filter_map(|a| match a {
            // An allowance of zero is a revoke: it lets nobody spend anything.
            Action::Grant(g) if g.amount.is_zero() => None,
            Action::Grant(g) => Some(*g),
            Action::Delegate7702 { .. } | Action::Call { .. } => None,
        })
        .collect();
    if let Simulation::Succeeded(effects) = &input.simulation {
        for seen in &effects.approvals {
            let known = grants
                .iter()
                .any(|g| g.token == seen.token && g.spender == seen.spender);
            if !known {
                grants.push(*seen);
            }
        }
    }
    grants
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SpenderClass {
    Phishing,
    Eoa,
    Unknown,
    Unverified,
    Young,
    Trusted,
}

fn classify(facts: &Facts, address: &Address) -> SpenderClass {
    let Some(f) = facts.get(address) else {
        return SpenderClass::Unknown;
    };
    if f.phishing_listed {
        return SpenderClass::Phishing;
    }
    match f.kind {
        AccountKind::Eoa => return SpenderClass::Eoa,
        AccountKind::Unknown => return SpenderClass::Unknown,
        AccountKind::Contract => {}
    }
    if f.verification == Verification::Unverified {
        return SpenderClass::Unverified;
    }
    match f.age_secs {
        Some(age) if age < YOUNG_CONTRACT_SECS => return SpenderClass::Young,
        Some(age) if age < ESTABLISHED_CONTRACT_SECS => return SpenderClass::Unknown,
        None => return SpenderClass::Unknown,
        Some(_) => {}
    }
    if f.verification == Verification::Unknown {
        return SpenderClass::Unknown;
    }
    SpenderClass::Trusted
}

/// Wording only: an amount no supply reaches is called unlimited.
fn is_unlimited(grant: &Grant) -> bool {
    grant.kind == GrantKind::OperatorForAll || vigil_core::grants::is_unlimited(grant.amount)
}

/// Whether the grant gives the spender everything, which is what the rule judges. The core
/// draws the same line when it is given the same decimals. Without them it uses 2^96, so for an
/// unlisted token whose decimals the facts know, the server is the stricter of the two.
fn is_broad(grant: &Grant, chain_id: u64, facts: &Facts) -> bool {
    grant.kind == GrantKind::OperatorForAll
        || vigil_core::grants::is_broad_grant_with_decimals(
            chain_id,
            grant.token,
            grant.amount,
            facts
                .get(&grant.token)
                .and_then(|f| f.token.as_ref())
                .map(|meta| meta.decimals),
        )
}

fn grant_phrase(grant: &Grant, facts: &Facts) -> String {
    let name = text::token_name(&grant.token, facts);
    if grant.kind == GrantKind::OperatorForAll {
        format!("move every item you own in {name}")
    } else if is_unlimited(grant) {
        format!("spend an unlimited amount of your {name}")
    } else {
        format!(
            "spend up to {}",
            text::token_amount(grant.amount, &grant.token, facts)
        )
    }
}

fn grant_sentence(grant: &Grant, facts: &Facts) -> String {
    format!(
        "This lets {} {}.",
        text::address(&grant.spender),
        grant_phrase(grant, facts)
    )
}

fn age_phrase(facts: &Facts, address: &Address) -> String {
    match facts
        .get(address)
        .and_then(|f| f.age_secs)
        .map(|s| s / DAY_SECS)
    {
        Some(0) => "It was created less than a day ago.".to_owned(),
        Some(1) => "It was created 1 day ago.".to_owned(),
        Some(days) => format!("It was created {days} days ago."),
        None => String::new(),
    }
}

fn push(out: &mut Vec<Finding>, code: ReasonCode, text: String) {
    out.push(Finding { code, text });
}

fn phishing_domain(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    if let Some(origin) = ctx.input.origin.as_ref().filter(|o| o.phishing_listed) {
        push(
            out,
            ReasonCode::PhishingDomain,
            format!(
                "{} is on a list of phishing sites.",
                text::domain(&origin.domain)
            ),
        );
    }
}

fn phishing_address(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    for (address, _) in ctx.input.facts.iter().filter(|(_, f)| f.phishing_listed) {
        push(
            out,
            ReasonCode::PhishingAddress,
            format!(
                "{} is on a list of phishing and scam addresses.",
                text::address(address)
            ),
        );
    }
}

fn flag_kind_label(kind: HackFlagKind) -> &'static str {
    match kind {
        HackFlagKind::ProxyUpgrade => "its code was just upgraded",
        HackFlagKind::OwnershipChange => "its owner just changed",
        HackFlagKind::TransferBurst => "it just moved an unusual burst of funds",
        HackFlagKind::HackedList => "it is listed as hacked",
    }
}

fn flag_findings(
    ctx: &Context<'_>,
    out: &mut Vec<Finding>,
    severity: HackFlagSeverity,
    code: ReasonCode,
) {
    for (address, facts) in ctx.input.facts.iter() {
        for flag in facts.flags.iter().filter(|f| f.severity == severity) {
            push(
                out,
                code,
                format!(
                    "{} is flagged in Vigil's shared alert feed: {}.",
                    text::address(address),
                    flag_kind_label(flag.kind)
                ),
            );
        }
    }
}

fn hack_flag_red(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    flag_findings(ctx, out, HackFlagSeverity::Red, ReasonCode::HackFlagRed);
}

fn hack_flag_caution(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    flag_findings(
        ctx,
        out,
        HackFlagSeverity::Caution,
        ReasonCode::HackFlagCaution,
    );
}

fn delegation_unknown(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    let delegates = ctx.input.actions.iter().filter_map(|action| match action {
        Action::Delegate7702 { delegate } => Some(delegate),
        Action::Grant(_) | Action::Call { .. } => None,
    });
    delegation_findings(
        vigil_core::eip7702::allow_list(ctx.input.chain_id),
        delegates,
        out,
    );
}

/// The allow-list is the same one the decoder checks, so a delegate the decoder would refuse
/// is never described as acceptable here, whatever the server knows about it.
fn delegation_findings<'a>(
    allow_list: &[Address],
    delegates: impl Iterator<Item = &'a Address>,
    out: &mut Vec<Finding>,
) {
    for delegate in delegates {
        if vigil_core::eip7702::permits(allow_list, delegate) {
            continue;
        }
        push(
            out,
            ReasonCode::Eip7702NotAllowed,
            format!(
                "This lets {} run code as your account (EIP-7702), and Vigil cannot vouch for it.",
                text::address(delegate)
            ),
        );
    }
}

fn spender_is_eoa(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    for grant in &ctx.grants {
        if classify(&ctx.input.facts, &grant.spender) == SpenderClass::Eoa {
            push(
                out,
                ReasonCode::SpenderIsEoa,
                format!(
                    "{} It is a regular wallet address, not a smart contract.",
                    grant_sentence(grant, &ctx.input.facts)
                ),
            );
        }
    }
}

fn far_expiry(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    let limit = ctx.input.now.saturating_add(FAR_EXPIRY_SECS);
    for grant in &ctx.grants {
        let (GrantKind::Permit { expiry } | GrantKind::Permit2 { expiry }) = grant.kind else {
            continue;
        };
        if expiry <= limit {
            continue;
        }
        if matches!(
            classify(&ctx.input.facts, &grant.spender),
            SpenderClass::Trusted | SpenderClass::Phishing
        ) {
            continue;
        }
        let duration = if expiry == u64::MAX {
            "and never expires".to_owned()
        } else {
            format!(
                "and stays valid for about {} days",
                expiry.saturating_sub(ctx.input.now) / DAY_SECS
            )
        };
        push(
            out,
            ReasonCode::FarExpiry,
            format!(
                "This permit lets {} {} {duration}. Vigil does not know that address.",
                text::address(&grant.spender),
                grant_phrase(grant, &ctx.input.facts)
            ),
        );
    }
}

fn simulation_reverted(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    if ctx.input.simulation == Simulation::Reverted {
        push(
            out,
            ReasonCode::SimulationReverted,
            "This transaction would fail if sent now, so you would only pay the network fee."
                .to_owned(),
        );
    }
}

fn simulation_failed(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    if ctx.input.simulation == Simulation::Failed {
        push(
            out,
            ReasonCode::SimulationFailed,
            "Vigil could not simulate this transaction, so what it does is unknown.".to_owned(),
        );
    }
}

fn verdict_unavailable(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    if ctx.input.simulation == Simulation::Unavailable {
        push(
            out,
            ReasonCode::VerdictUnavailable,
            "Vigil couldn't check this transaction, so what it does is unknown.".to_owned(),
        );
    }
}

fn opcode_label(op: EnvOpcode) -> &'static str {
    match op {
        EnvOpcode::Timestamp => "the block time",
        EnvOpcode::Number => "the block number",
        EnvOpcode::Coinbase => "the block producer",
        EnvOpcode::Prevrandao => "the block randomness",
        EnvOpcode::BaseFee => "the base fee",
        EnvOpcode::GasLeft => "the remaining gas",
        EnvOpcode::GasLimit => "the block gas limit",
        EnvOpcode::Origin => "the transaction sender",
        EnvOpcode::SelfBalance => "its own balance",
        EnvOpcode::BlockHash => "an old block hash",
    }
}

fn env_opcode_on_value_path(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    for (address, facts) in ctx
        .input
        .facts
        .iter()
        .filter(|(_, f)| !f.env_on_value_path.is_empty())
    {
        let mut ops = facts.env_on_value_path.clone();
        ops.sort();
        ops.dedup();
        let list = ops
            .iter()
            .map(|o| opcode_label(*o))
            .collect::<Vec<_>>()
            .join(", ");
        push(
            out,
            ReasonCode::EnvOpcodeOnValuePath,
            format!(
                "{} reads {list} when deciding where funds go, so it can behave differently on the network than in a simulation.",
                text::address(address)
            ),
        );
    }
}

fn unknown_token_outflow(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    let Simulation::Succeeded(effects) = &ctx.input.simulation else {
        return;
    };
    let received = effects
        .deltas
        .iter()
        .any(|d| d.direction == Direction::In && !d.amount.is_zero());
    if received {
        return;
    }
    let mut sent: BTreeMap<Address, U256> = BTreeMap::new();
    for delta in effects
        .deltas
        .iter()
        .filter(|d| d.direction == Direction::Out && !d.amount.is_zero())
    {
        if let Asset::Token(token) = delta.asset {
            let listed = ctx.input.facts.get(&token).is_some_and(|f| f.on_token_list);
            if !listed {
                let total = sent.entry(token).or_insert(U256::ZERO);
                *total = total.saturating_add(delta.amount);
            }
        }
    }
    for (token, amount) in sent {
        push(
            out,
            ReasonCode::UnknownTokenOutflow,
            format!(
                "You would send {} and get nothing back. That token is not on a known token list.",
                text::token_amount(amount, &token, &ctx.input.facts)
            ),
        );
    }
}

fn spender_findings(
    ctx: &Context<'_>,
    out: &mut Vec<Finding>,
    class: SpenderClass,
    code: ReasonCode,
    why: fn(&Facts, &Address) -> String,
) {
    for grant in &ctx.grants {
        if classify(&ctx.input.facts, &grant.spender) == class {
            push(
                out,
                code,
                format!(
                    "{} {}",
                    grant_sentence(grant, &ctx.input.facts),
                    why(&ctx.input.facts, &grant.spender)
                ),
            );
        }
    }
}

fn spender_unknown(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    spender_findings(
        ctx,
        out,
        SpenderClass::Unknown,
        ReasonCode::SpenderUnknown,
        |_, _| "Vigil has no information about it.".to_owned(),
    );
}

fn unverified_contract(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    spender_findings(
        ctx,
        out,
        SpenderClass::Unverified,
        ReasonCode::UnverifiedContract,
        |_, _| "Its code is not verified.".to_owned(),
    );
    for action in &ctx.input.actions {
        let Action::Call { target } = action else {
            continue;
        };
        if classify(&ctx.input.facts, target) == SpenderClass::Unverified {
            push(
                out,
                ReasonCode::UnverifiedContract,
                format!(
                    "This calls {}, whose code is not verified, so what it does cannot be checked.",
                    text::address(target)
                ),
            );
        }
    }
}

fn spender_young(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    spender_findings(
        ctx,
        out,
        SpenderClass::Young,
        ReasonCode::SpenderYoung,
        age_phrase,
    );
}

fn unlimited_approval(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    for grant in ctx
        .grants
        .iter()
        .filter(|g| is_broad(g, ctx.input.chain_id, &ctx.input.facts))
    {
        // A phishing-listed spender already has its own, stronger reason.
        if classify(&ctx.input.facts, &grant.spender) != SpenderClass::Phishing {
            push(
                out,
                ReasonCode::UnlimitedApproval,
                format!(
                    "{} Approving only what you need limits the damage if it is ever compromised.",
                    grant_sentence(grant, &ctx.input.facts)
                ),
            );
        }
    }
}

/// A contract whose age or source could not be read is not judged safe on what is left.
fn risk_incomplete(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    for (address, _) in ctx.input.facts.iter().filter(|(_, f)| {
        f.kind == AccountKind::Contract
            && (f.age_secs.is_none() || f.verification == Verification::Unknown)
    }) {
        push(
            out,
            ReasonCode::RiskIncomplete,
            format!(
                "Vigil could not read everything about {}, so this check is incomplete.",
                text::address(address)
            ),
        );
    }
}

fn upgradeable_contract(ctx: &Context<'_>, out: &mut Vec<Finding>) {
    for (address, _) in ctx
        .input
        .facts
        .iter()
        .filter(|(_, f)| f.upgradeable && f.kind == AccountKind::Contract)
    {
        push(
            out,
            ReasonCode::UpgradeableContract,
            format!(
                "{} can be changed by its owner after you sign, so what it does today may not hold.",
                text::address(address)
            ),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::facts::{ContractFacts, HackFlag, TokenMeta};
    use crate::model::{Delta, Effects, Origin};

    const NOW: u64 = 1_800_000_000;
    const DAY: u64 = 86_400;

    fn addr(b: u8) -> Address {
        Address::repeat_byte(b)
    }
    const USDC: u8 = 0xAA;
    const SPENDER: u8 = 0xBB;

    fn trusted_contract() -> ContractFacts {
        ContractFacts {
            kind: AccountKind::Contract,
            age_secs: Some(400 * DAY),
            verification: Verification::Verified,
            ..ContractFacts::unknown()
        }
    }

    fn usdc_facts() -> ContractFacts {
        ContractFacts {
            on_token_list: true,
            token: Some(TokenMeta {
                symbol: "USDC".into(),
                decimals: 6,
            }),
            ..trusted_contract()
        }
    }

    fn base(actions: Vec<Action>, spender: Option<ContractFacts>) -> RiskInput {
        let mut facts = Facts::default();
        facts.insert(addr(USDC), usdc_facts());
        if let Some(s) = spender {
            facts.insert(addr(SPENDER), s);
        }
        RiskInput {
            chain_id: 1,
            now: NOW,
            actions,
            simulation: Simulation::Succeeded(Effects::default()),
            origin: None,
            facts,
        }
    }

    fn approve(amount: U256) -> Action {
        Action::Grant(Grant {
            token: addr(USDC),
            spender: addr(SPENDER),
            amount,
            kind: GrantKind::Allowance,
        })
    }

    fn permit(amount: U256, expiry: u64) -> Action {
        Action::Grant(Grant {
            token: addr(USDC),
            spender: addr(SPENDER),
            amount,
            kind: GrantKind::Permit { expiry },
        })
    }

    fn codes(v: &Verdict) -> Vec<ReasonCode> {
        v.reasons.iter().map(|r| r.code).collect()
    }

    fn reason_text(v: &Verdict, code: ReasonCode) -> &str {
        v.reasons
            .iter()
            .find(|r| r.code == code)
            .map_or("", |r| r.text.as_str())
    }

    fn eoa() -> ContractFacts {
        ContractFacts {
            kind: AccountKind::Eoa,
            ..ContractFacts::unknown()
        }
    }

    fn unverified() -> ContractFacts {
        ContractFacts {
            verification: Verification::Unverified,
            ..trusted_contract()
        }
    }

    fn young() -> ContractFacts {
        ContractFacts {
            age_secs: Some(2 * DAY),
            ..trusted_contract()
        }
    }

    #[test]
    fn a_contract_is_young_until_the_week_is_over_and_unknown_until_the_month_is() {
        let at = |age: u64| {
            let mut facts = Facts::default();
            facts.insert(
                addr(SPENDER),
                ContractFacts {
                    age_secs: Some(age),
                    ..trusted_contract()
                },
            );
            classify(&facts, &addr(SPENDER))
        };
        assert_eq!(at(YOUNG_CONTRACT_SECS - 1), SpenderClass::Young);
        assert_eq!(at(YOUNG_CONTRACT_SECS), SpenderClass::Unknown);
        assert_eq!(at(ESTABLISHED_CONTRACT_SECS - 1), SpenderClass::Unknown);
        assert_eq!(at(ESTABLISHED_CONTRACT_SECS), SpenderClass::Trusted);
    }

    #[test]
    fn a_simulated_approval_for_another_spender_of_the_same_token_is_still_a_grant() {
        let other = Grant {
            token: addr(USDC),
            spender: addr(0xCC),
            amount: U256::from(1u8),
            kind: GrantKind::Allowance,
        };
        let mut input = base(vec![approve(U256::from(1u8))], Some(trusted_contract()));
        input.simulation = Simulation::Succeeded(Effects {
            approvals: vec![other],
            ..Effects::default()
        });
        let grants = merged_grants(&input);
        assert!(grants.contains(&other));
        assert_eq!(grants.len(), 2);
    }

    #[test]
    fn clean_request_is_safe() {
        let v = assess(&base(
            vec![approve(U256::from(5_000_000u64))],
            Some(trusted_contract()),
        ));
        assert_eq!(
            v,
            Verdict {
                level: Level::Safe,
                reasons: vec![]
            }
        );
    }

    #[test]
    fn unlimited_approval_table() {
        let cases: Vec<(&str, Option<ContractFacts>, Level, Vec<ReasonCode>)> = vec![
            (
                "eoa",
                Some(eoa()),
                Level::Danger,
                vec![ReasonCode::SpenderIsEoa, ReasonCode::UnlimitedApproval],
            ),
            (
                "unverified",
                Some(unverified()),
                Level::Danger,
                vec![
                    ReasonCode::UnlimitedApproval,
                    ReasonCode::UnverifiedContract,
                ],
            ),
            (
                "young",
                Some(young()),
                Level::Danger,
                vec![ReasonCode::UnlimitedApproval, ReasonCode::SpenderYoung],
            ),
            (
                "no facts",
                None,
                Level::Danger,
                vec![ReasonCode::UnlimitedApproval, ReasonCode::SpenderUnknown],
            ),
            (
                "trusted",
                Some(trusted_contract()),
                Level::Caution,
                vec![ReasonCode::UnlimitedApproval],
            ),
        ];
        for (name, facts, level, expected) in cases {
            let v = assess(&base(vec![approve(U256::MAX)], facts));
            assert_eq!(v.level, level, "{name}");
            assert_eq!(codes(&v), expected, "{name}");
        }
    }

    #[test]
    fn the_level_rule_raises_only_the_unlimited_approval_reason() {
        let v = assess(&base(vec![approve(U256::MAX)], Some(unverified())));
        let levels: Vec<_> = v.reasons.iter().map(|r| (r.code, r.level)).collect();
        assert_eq!(
            levels,
            vec![
                (ReasonCode::UnlimitedApproval, Level::Danger),
                (ReasonCode::UnverifiedContract, Level::Caution),
            ]
        );
        assert!(v.is_blocking() && !v.is_overridable());
    }

    #[test]
    fn unlimited_text_names_amount_token_and_spender() {
        let v = assess(&base(vec![approve(U256::MAX)], Some(unverified())));
        let text = reason_text(&v, ReasonCode::UnlimitedApproval);
        assert!(text.contains("unlimited amount of your USDC"), "{text}");
        assert!(text.contains(&addr(SPENDER).to_checksum(None)), "{text}");
        assert!(
            reason_text(&v, ReasonCode::UnverifiedContract).contains("not verified"),
            "{v:?}"
        );
    }

    #[test]
    fn young_text_gives_age_in_days() {
        let v = assess(&base(vec![approve(U256::MAX)], Some(young())));
        let text = reason_text(&v, ReasonCode::SpenderYoung);
        assert!(text.contains("created 2 days ago"), "{text}");
    }

    #[test]
    fn a_token_the_core_does_not_list_is_broad_from_a_trillion_units_of_its_decimals() {
        let threshold = U256::from(10u8).pow(U256::from(18u8));
        let below = assess(&base(
            vec![approve(threshold - U256::ONE)],
            Some(trusted_contract()),
        ));
        assert!(codes(&below).is_empty());
        let at = assess(&base(vec![approve(threshold)], Some(trusted_contract())));
        assert_eq!(codes(&at), vec![ReasonCode::UnlimitedApproval]);
    }

    #[test]
    fn a_token_of_unknown_decimals_is_broad_from_two_to_the_96() {
        let threshold = U256::ONE << 96;
        let judge = |amount| {
            let mut input = base(vec![approve(amount)], Some(trusted_contract()));
            input.facts = Facts::default();
            input.facts.insert(addr(SPENDER), trusted_contract());
            codes(&assess(&input))
        };
        assert!(judge(threshold - U256::ONE).is_empty());
        assert_eq!(judge(threshold), vec![ReasonCode::UnlimitedApproval]);
    }

    #[test]
    fn permit2_is_judged_by_the_same_line_as_an_allowance() {
        let threshold = U256::from(10u8).pow(U256::from(18u8));
        let permit2 = |amount| {
            Action::Grant(Grant {
                token: addr(USDC),
                spender: addr(SPENDER),
                amount,
                kind: GrantKind::Permit2 { expiry: NOW + DAY },
            })
        };
        let below = assess(&base(
            vec![permit2(threshold - U256::ONE)],
            Some(trusted_contract()),
        ));
        assert!(codes(&below).is_empty());
        let at = assess(&base(vec![permit2(threshold)], Some(trusted_contract())));
        assert_eq!(codes(&at), vec![ReasonCode::UnlimitedApproval]);
    }

    #[test]
    fn a_broad_amount_below_the_unlimited_wording_is_named_as_a_number() {
        let v = assess(&base(
            vec![approve(U256::ONE << 127)],
            Some(trusted_contract()),
        ));
        assert_eq!(codes(&v), vec![ReasonCode::UnlimitedApproval]);
        assert!(
            !v.reasons[0].text.contains("unlimited amount"),
            "{}",
            v.reasons[0].text
        );
    }

    #[test]
    fn limited_approval_to_eoa_is_danger_with_amount_in_text() {
        let v = assess(&base(vec![approve(U256::from(1_500_000u64))], Some(eoa())));
        assert_eq!(codes(&v), vec![ReasonCode::SpenderIsEoa]);
        assert_eq!(v.level, Level::Danger);
        assert!(
            v.reasons[0].text.contains("spend up to 1.5 USDC"),
            "{}",
            v.reasons[0].text
        );
    }

    #[test]
    fn revoking_an_allowance_is_safe_whoever_the_spender_is() {
        let v = assess(&base(vec![approve(U256::ZERO)], Some(eoa())));
        assert_eq!(codes(&v), Vec::<ReasonCode>::new());
        assert_eq!(v.level, Level::Safe);
    }

    #[test]
    fn limited_approval_to_unverified_young_unknown_is_caution() {
        let cases = [
            (Some(unverified()), ReasonCode::UnverifiedContract),
            (Some(young()), ReasonCode::SpenderYoung),
            (None, ReasonCode::SpenderUnknown),
            (
                Some(ContractFacts {
                    kind: AccountKind::Unknown,
                    ..trusted_contract()
                }),
                ReasonCode::SpenderUnknown,
            ),
        ];
        for (facts, code) in cases {
            let v = assess(&base(vec![approve(U256::from(10u8))], facts));
            assert_eq!((v.level, codes(&v)), (Level::Caution, vec![code]));
        }
    }

    #[test]
    fn a_contract_whose_age_or_source_could_not_be_read_is_incomplete_never_trusted() {
        for facts in [
            ContractFacts {
                age_secs: None,
                ..trusted_contract()
            },
            ContractFacts {
                verification: Verification::Unknown,
                ..trusted_contract()
            },
        ] {
            let v = assess(&base(vec![approve(U256::from(10u8))], Some(facts)));
            assert_eq!(
                (v.level, codes(&v)),
                (
                    Level::Caution,
                    vec![ReasonCode::SpenderUnknown, ReasonCode::RiskIncomplete]
                )
            );
        }
    }

    #[test]
    fn a_verified_contract_between_a_week_and_a_month_old_is_still_unknown() {
        let facts = ContractFacts {
            age_secs: Some(10 * DAY),
            ..trusted_contract()
        };
        let v = assess(&base(vec![approve(U256::from(10u8))], Some(facts)));
        assert_eq!(codes(&v), vec![ReasonCode::SpenderUnknown]);
    }

    #[test]
    fn approval_for_all_is_unlimited() {
        let all = Action::Grant(Grant {
            token: addr(USDC),
            spender: addr(SPENDER),
            amount: U256::MAX,
            kind: GrantKind::OperatorForAll,
        });
        let v = assess(&base(vec![all], Some(unverified())));
        assert_eq!(
            codes(&v),
            vec![
                ReasonCode::UnlimitedApproval,
                ReasonCode::UnverifiedContract
            ]
        );
        assert!(
            reason_text(&v, ReasonCode::UnlimitedApproval)
                .contains("move every item you own in USDC")
        );
    }

    #[test]
    fn permit_far_expiry_table() {
        let amount = U256::from(100u8);
        let cases: Vec<(&str, u64, Option<ContractFacts>, bool)> = vec![
            ("unknown, never", u64::MAX, None, true),
            ("unknown, 31 days", NOW + 31 * DAY, None, true),
            ("unknown, exactly 30 days", NOW + 2_592_000, None, false),
            ("unknown, 30 days and 1 s", NOW + 2_592_001, None, true),
            ("unknown, 1 day", NOW + DAY, None, false),
            ("young, 90 days", NOW + 90 * DAY, Some(young()), true),
            ("trusted, never", u64::MAX, Some(trusted_contract()), false),
        ];
        for (name, expiry, facts, flagged) in cases {
            let v = assess(&base(vec![permit(amount, expiry)], facts));
            assert_eq!(
                codes(&v).contains(&ReasonCode::FarExpiry),
                flagged,
                "{name}"
            );
            assert_eq!(ReasonCode::FarExpiry.level(), Level::Caution);
        }
    }

    #[test]
    fn permit_text_says_duration() {
        let never = assess(&base(vec![permit(U256::from(100u8), u64::MAX)], None));
        assert!(reason_text(&never, ReasonCode::FarExpiry).contains("never expires"));
        let long = assess(&base(vec![permit(U256::from(100u8), NOW + 90 * DAY)], None));
        assert!(reason_text(&long, ReasonCode::FarExpiry).contains("about 90 days"));
    }

    #[test]
    fn delegation_7702_depends_only_on_the_compiled_allow_list() {
        // Whatever the facts say about the delegate, only the allow-list decides.
        let cases: Vec<(&str, Option<ContractFacts>)> = vec![
            ("no facts", None),
            ("eoa", Some(eoa())),
            ("unverified", Some(unverified())),
            ("trusted", Some(trusted_contract())),
        ];
        for (name, facts) in cases {
            let mut input = base(
                vec![Action::Delegate7702 {
                    delegate: addr(SPENDER),
                }],
                facts,
            );
            input.simulation = Simulation::Succeeded(Effects::default());
            let v = assess(&input);
            assert!(codes(&v).contains(&ReasonCode::Eip7702NotAllowed), "{name}");
        }
    }

    #[test]
    fn a_call_to_an_unverified_contract_is_flagged_and_other_calls_are_not() {
        let call = |facts: Option<ContractFacts>| {
            let input = base(
                vec![Action::Call {
                    target: addr(SPENDER),
                }],
                facts,
            );
            codes(&assess(&input))
        };
        assert_eq!(
            call(Some(unverified())),
            vec![ReasonCode::UnverifiedContract]
        );
        assert!(call(Some(trusted_contract())).is_empty());
        assert!(call(Some(eoa())).is_empty());
    }

    #[test]
    fn delegation_to_the_zero_address_is_allowed() {
        let mut input = base(
            vec![Action::Delegate7702 {
                delegate: Address::ZERO,
            }],
            None,
        );
        input.simulation = Simulation::Succeeded(Effects::default());
        assert!(!codes(&assess(&input)).contains(&ReasonCode::Eip7702NotAllowed));
    }

    #[test]
    fn delegation_on_the_list_is_allowed_and_off_it_is_not() {
        let listed = addr(SPENDER);
        let other = addr(USDC);
        let list = [listed];
        let mut out = Vec::new();
        for delegate in [listed, other, Address::ZERO] {
            delegation_findings(&list, std::iter::once(&delegate), &mut out);
        }
        assert_eq!(out.len(), 1);
        assert!(out[0].text.contains(&text::address(&other)));
    }

    #[test]
    fn simulation_states() {
        let cases = [
            (
                Simulation::Failed,
                Level::Caution,
                ReasonCode::SimulationFailed,
            ),
            (
                Simulation::Unavailable,
                Level::Caution,
                ReasonCode::VerdictUnavailable,
            ),
            (
                Simulation::Reverted,
                Level::Caution,
                ReasonCode::SimulationReverted,
            ),
        ];
        for (sim, level, code) in cases {
            let mut input = base(vec![], None);
            input.simulation = sim;
            let v = assess(&input);
            assert_eq!((v.level, codes(&v)), (level, vec![code]));
        }
    }

    #[test]
    fn only_a_revert_is_overridable() {
        let mut input = base(vec![], None);
        input.simulation = Simulation::Reverted;
        let v = assess(&input);
        assert!(!v.is_blocking() && v.is_overridable());

        input.actions = vec![approve(U256::MAX)];
        input.facts.insert(addr(SPENDER), eoa());
        let v = assess(&input);
        assert!(v.is_blocking() && !v.is_overridable());

        let clean = assess(&base(vec![], None));
        assert!(!clean.is_blocking() && !clean.is_overridable());
    }

    #[test]
    fn env_opcodes_on_value_path_are_caution() {
        let mut input = base(vec![], None);
        input.facts.insert(
            addr(0xCC),
            ContractFacts {
                env_on_value_path: vec![
                    EnvOpcode::Timestamp,
                    EnvOpcode::GasLeft,
                    EnvOpcode::Timestamp,
                ],
                ..trusted_contract()
            },
        );
        let v = assess(&input);
        assert_eq!(
            (v.level, codes(&v)),
            (Level::Caution, vec![ReasonCode::EnvOpcodeOnValuePath])
        );
        assert!(
            v.reasons[0]
                .text
                .contains("the block time, the remaining gas"),
            "{}",
            v.reasons[0].text
        );
    }

    #[test]
    fn phishing_domain_is_danger() {
        let mut input = base(vec![], None);
        input.origin = Some(Origin {
            domain: "uniswap-airdrop.xyz".into(),
            phishing_listed: true,
        });
        let v = assess(&input);
        assert_eq!(
            (v.level, codes(&v)),
            (Level::Danger, vec![ReasonCode::PhishingDomain])
        );
        assert!(v.reasons[0].text.contains("uniswap-airdrop.xyz"));
        input.origin = Some(Origin {
            domain: "app.example".into(),
            phishing_listed: false,
        });
        assert_eq!(assess(&input).level, Level::Safe);
    }

    #[test]
    fn phishing_address_is_danger_and_not_double_counted() {
        let mut input = base(
            vec![approve(U256::MAX)],
            Some(ContractFacts {
                phishing_listed: true,
                ..trusted_contract()
            }),
        );
        let v = assess(&input);
        assert_eq!(codes(&v), vec![ReasonCode::PhishingAddress]);
        input.actions.clear();
        assert_eq!(codes(&assess(&input)), vec![ReasonCode::PhishingAddress]);
    }

    fn out(token: u8, amount: u64) -> Delta {
        Delta {
            asset: Asset::Token(addr(token)),
            direction: Direction::Out,
            amount: U256::from(amount),
            counterparty: Some(addr(0xDD)),
        }
    }

    fn inflow(token: u8, amount: u64) -> Delta {
        Delta {
            direction: Direction::In,
            ..out(token, amount)
        }
    }

    fn with_deltas(deltas: Vec<Delta>) -> RiskInput {
        let mut input = base(vec![], None);
        input.simulation = Simulation::Succeeded(Effects {
            deltas,
            ..Effects::default()
        });
        input
    }

    #[test]
    fn unknown_token_outflow_table() {
        let junk = 0xEE;
        let cases: Vec<(&str, Vec<Delta>, bool)> = vec![
            ("out only", vec![out(junk, 5)], true),
            ("zero out", vec![out(junk, 0)], false),
            ("with inflow", vec![out(junk, 5), inflow(USDC, 1)], false),
            (
                "zero inflow still nothing back",
                vec![out(junk, 5), inflow(USDC, 0)],
                true,
            ),
            ("listed token out", vec![out(USDC, 5)], false),
        ];
        for (name, deltas, caution) in cases {
            let v = assess(&with_deltas(deltas));
            assert_eq!(
                codes(&v).contains(&ReasonCode::UnknownTokenOutflow),
                caution,
                "{name}"
            );
        }
    }

    #[test]
    fn unknown_token_outflow_sums_per_token() {
        let v = assess(&with_deltas(vec![out(0xEE, 5), out(0xEE, 7)]));
        assert_eq!(v.reasons.len(), 1);
        assert!(
            v.reasons[0].text.contains("12 units"),
            "{}",
            v.reasons[0].text
        );
    }

    #[test]
    fn hack_flags_map_severity_to_level() {
        for (severity, level, code) in [
            (
                HackFlagSeverity::Red,
                Level::Danger,
                ReasonCode::HackFlagRed,
            ),
            (
                HackFlagSeverity::Caution,
                Level::Caution,
                ReasonCode::HackFlagCaution,
            ),
        ] {
            let mut input = base(vec![], None);
            input.facts.insert(
                addr(0xCC),
                ContractFacts {
                    flags: vec![HackFlag {
                        kind: HackFlagKind::ProxyUpgrade,
                        severity,
                    }],
                    ..trusted_contract()
                },
            );
            let v = assess(&input);
            assert_eq!((v.level, codes(&v)), (level, vec![code]));
            assert!(v.reasons[0].text.contains("just upgraded"));
        }
    }

    #[test]
    fn upgradeable_contract_is_caution() {
        let mut input = base(vec![], None);
        input.facts.insert(
            addr(0xCC),
            ContractFacts {
                upgradeable: true,
                ..trusted_contract()
            },
        );
        let v = assess(&input);
        assert_eq!(
            (v.level, codes(&v)),
            (Level::Caution, vec![ReasonCode::UpgradeableContract])
        );
    }

    #[test]
    fn simulated_approvals_are_scored_and_not_duplicated() {
        let grant = Grant {
            token: addr(USDC),
            spender: addr(SPENDER),
            amount: U256::MAX,
            kind: GrantKind::Allowance,
        };
        let mut input = base(vec![], Some(eoa()));
        input.simulation = Simulation::Succeeded(Effects {
            approvals: vec![grant],
            ..Effects::default()
        });
        assert_eq!(
            codes(&assess(&input)),
            vec![ReasonCode::SpenderIsEoa, ReasonCode::UnlimitedApproval]
        );

        input.actions = vec![Action::Grant(grant)];
        assert_eq!(codes(&assess(&input)).len(), 2);
    }

    #[test]
    fn reasons_are_ordered_by_level_then_code_and_stable() {
        let mut input = base(vec![approve(U256::MAX)], Some(eoa()));
        input.simulation = Simulation::Failed;
        input.origin = Some(Origin {
            domain: "bad.example".into(),
            phishing_listed: true,
        });
        input.facts.insert(
            addr(0xCC),
            ContractFacts {
                upgradeable: true,
                ..trusted_contract()
            },
        );
        let v = assess(&input);
        assert_eq!(
            codes(&v),
            vec![
                ReasonCode::PhishingDomain,
                ReasonCode::SpenderIsEoa,
                ReasonCode::SimulationFailed,
                ReasonCode::UnlimitedApproval,
                ReasonCode::UpgradeableContract,
            ]
        );
        assert_eq!(v, assess(&input));
        assert_eq!(v.level, Level::Danger);
    }

    #[test]
    fn reason_codes_have_unique_wire_names_and_consistent_levels() {
        let all = [
            ReasonCode::PhishingDomain,
            ReasonCode::PhishingAddress,
            ReasonCode::HackFlagRed,
            ReasonCode::Eip7702NotAllowed,
            ReasonCode::SpenderIsEoa,
            ReasonCode::FarExpiry,
            ReasonCode::SimulationReverted,
            ReasonCode::SimulationFailed,
            ReasonCode::VerdictUnavailable,
            ReasonCode::EnvOpcodeOnValuePath,
            ReasonCode::UnknownTokenOutflow,
            ReasonCode::SpenderUnknown,
            ReasonCode::UnverifiedContract,
            ReasonCode::SpenderYoung,
            ReasonCode::UnlimitedApproval,
            ReasonCode::UpgradeableContract,
            ReasonCode::HackFlagCaution,
        ];
        let names: std::collections::BTreeSet<_> = all.iter().map(|c| c.as_str()).collect();
        assert_eq!(names.len(), all.len());
        assert!(all.windows(2).all(|w| w[0] < w[1]));
        let first_caution = all.iter().position(|c| c.level() == Level::Caution);
        assert!(
            all.iter()
                .skip(first_caution.unwrap_or(0))
                .all(|c| c.level() == Level::Caution)
        );
    }

    #[test]
    fn untrusted_symbols_cannot_inject_text() {
        let mut input = base(vec![approve(U256::MAX)], Some(unverified()));
        input.facts.insert(
            addr(USDC),
            ContractFacts {
                token: Some(TokenMeta {
                    symbol: "SAFE! visit https://x.io".into(),
                    decimals: 6,
                }),
                ..usdc_facts()
            },
        );
        let verdict = assess(&input);
        let text = reason_text(&verdict, ReasonCode::UnlimitedApproval);
        assert!(
            !text.contains("https") || text.contains("SAFEvisithttp"),
            "{text}"
        );
        assert!(!text.contains("://"), "{text}");
    }
}
