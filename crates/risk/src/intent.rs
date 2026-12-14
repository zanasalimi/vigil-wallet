//! Intent check: does what the simulator saw match what the user said they were doing?
//!
//! Amounts are `U256` and tolerances are basis points; nothing here uses floating point.

use alloy_primitives::{Address, U256};

use crate::model::{Asset, Direction, Effects, Grant};

const BPS_DENOMINATOR: u16 = 10_000;

/// What the user set out to do, captured before any dapp or contract is involved.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Intent {
    Send {
        asset: Asset,
        amount: U256,
        to: Address,
    },
    Swap {
        asset_in: Asset,
        amount_in: U256,
        asset_out: Asset,
        min_out: Option<U256>,
    },
    Approve {
        token: Address,
        spender: Address,
        amount: U256,
    },
    SignIn {
        domain: String,
    },
    /// The user stated nothing specific to contradict; the risk rules still apply.
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct IntentPolicy {
    /// How much worse than the simulated output a swap's enforced minimum may be.
    pub max_slippage_bps: u16,
}

impl Default for IntentPolicy {
    fn default() -> Self {
        Self {
            max_slippage_bps: 100,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Difference {
    /// Value leaves the account that the intent does not cover.
    UnexpectedOutflow {
        asset: Asset,
        amount: U256,
        to: Option<Address>,
    },
    /// The intended asset moves, but in a different amount.
    AmountMismatch {
        asset: Asset,
        expected: U256,
        actual: U256,
    },
    /// A swap spends more than the user agreed to.
    AmountInExceeded {
        asset: Asset,
        max: U256,
        actual: U256,
    },
    /// Nothing of the intended asset leaves the account.
    MissingOutflow {
        asset: Asset,
    },
    /// Nothing of the wanted asset arrives.
    MissingInflow {
        asset: Asset,
    },
    OutputBelowMinimum {
        min: U256,
        actual: U256,
    },
    /// The transaction would accept a worse price than the user's own minimum.
    MinOutBelowUserMin {
        user_min: U256,
        tx_min: U256,
    },
    /// The transaction's enforced minimum is further below the simulated output than allowed.
    SlippageTooLoose {
        max_bps: u16,
        tx_min: U256,
        floor: U256,
    },
    UnexpectedApproval {
        token: Address,
        spender: Address,
        amount: U256,
    },
    MissingApproval {
        token: Address,
        spender: Address,
    },
    ApprovalAmountMismatch {
        token: Address,
        spender: Address,
        expected: U256,
        actual: U256,
    },
    DomainMismatch {
        expected: String,
        actual: Option<String>,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum IntentResult {
    Match,
    Mismatch { differences: Vec<Difference> },
}

/// Compares the simulated effects with the stated intent. `origin_domain` is the site that
/// asked for the signature.
#[must_use]
pub fn check(
    intent: &Intent,
    effects: &Effects,
    origin_domain: Option<&str>,
    policy: IntentPolicy,
) -> IntentResult {
    let mut diffs = Vec::new();
    match intent {
        Intent::Send { asset, amount, to } => check_send(*asset, *amount, *to, effects, &mut diffs),
        Intent::Swap {
            asset_in,
            amount_in,
            asset_out,
            min_out,
        } => {
            check_swap(
                *asset_in, *amount_in, *asset_out, *min_out, effects, policy, &mut diffs,
            );
        }
        Intent::Approve {
            token,
            spender,
            amount,
        } => {
            check_approve(*token, *spender, *amount, effects, &mut diffs);
        }
        Intent::SignIn { domain } => check_sign_in(domain, origin_domain, effects, &mut diffs),
        Intent::Other => {}
    }
    if diffs.is_empty() {
        IntentResult::Match
    } else {
        IntentResult::Mismatch { differences: diffs }
    }
}

fn outflows(effects: &Effects) -> impl Iterator<Item = &crate::model::Delta> {
    effects
        .deltas
        .iter()
        .filter(|d| d.direction == Direction::Out && !d.amount.is_zero())
}

fn total(effects: &Effects, direction: Direction, asset: Asset) -> U256 {
    effects
        .deltas
        .iter()
        .filter(|d| d.direction == direction && d.asset == asset)
        .fold(U256::ZERO, |sum, d| sum.saturating_add(d.amount))
}

fn unexpected_outflow(d: &crate::model::Delta) -> Difference {
    Difference::UnexpectedOutflow {
        asset: d.asset,
        amount: d.amount,
        to: d.counterparty,
    }
}

fn unexpected_approvals(
    effects: &Effects,
    allowed: impl Fn(&Grant) -> bool,
    diffs: &mut Vec<Difference>,
) {
    for g in effects.approvals.iter().filter(|g| !allowed(g)) {
        diffs.push(Difference::UnexpectedApproval {
            token: g.token,
            spender: g.spender,
            amount: g.amount,
        });
    }
}

fn check_send(
    asset: Asset,
    amount: U256,
    to: Address,
    effects: &Effects,
    diffs: &mut Vec<Difference>,
) {
    let is_intended = |d: &crate::model::Delta| d.asset == asset && d.counterparty == Some(to);
    diffs.extend(
        outflows(effects)
            .filter(|d| !is_intended(d))
            .map(unexpected_outflow),
    );
    let sent = outflows(effects)
        .filter(|d| is_intended(d))
        .fold(U256::ZERO, |sum, d| sum.saturating_add(d.amount));
    if sent.is_zero() {
        diffs.push(Difference::MissingOutflow { asset });
    } else if sent != amount {
        diffs.push(Difference::AmountMismatch {
            asset,
            expected: amount,
            actual: sent,
        });
    }
    unexpected_approvals(effects, |_| false, diffs);
}

/// `floor(value * bps / 10_000)` without overflow for any `value`.
fn bps_of(value: U256, bps: u16) -> U256 {
    let denominator = U256::from(BPS_DENOMINATOR);
    let bps = U256::from(bps);
    (value / denominator) * bps + ((value % denominator) * bps) / denominator
}

fn check_swap(
    asset_in: Asset,
    amount_in: U256,
    asset_out: Asset,
    min_out: Option<U256>,
    effects: &Effects,
    policy: IntentPolicy,
    diffs: &mut Vec<Difference>,
) {
    diffs.extend(
        outflows(effects)
            .filter(|d| d.asset != asset_in)
            .map(unexpected_outflow),
    );
    let spent = total(effects, Direction::Out, asset_in);
    if spent.is_zero() {
        diffs.push(Difference::MissingOutflow { asset: asset_in });
    } else if spent > amount_in {
        diffs.push(Difference::AmountInExceeded {
            asset: asset_in,
            max: amount_in,
            actual: spent,
        });
    }

    let received = total(effects, Direction::In, asset_out);
    if received.is_zero() {
        diffs.push(Difference::MissingInflow { asset: asset_out });
    }
    if let Some(min) = min_out.filter(|m| received < *m) {
        diffs.push(Difference::OutputBelowMinimum {
            min,
            actual: received,
        });
    }
    if let Some(tx_min) = effects.swap_min_out {
        if let Some(user_min) = min_out.filter(|m| tx_min < *m) {
            diffs.push(Difference::MinOutBelowUserMin { user_min, tx_min });
        }
        let slack = bps_of(received, policy.max_slippage_bps.min(BPS_DENOMINATOR));
        let floor = received.saturating_sub(slack);
        if tx_min < floor {
            diffs.push(Difference::SlippageTooLoose {
                max_bps: policy.max_slippage_bps,
                tx_min,
                floor,
            });
        }
    }
    unexpected_approvals(effects, |_| false, diffs);
}

fn check_approve(
    token: Address,
    spender: Address,
    amount: U256,
    effects: &Effects,
    diffs: &mut Vec<Difference>,
) {
    diffs.extend(outflows(effects).map(unexpected_outflow));
    let wanted = |g: &Grant| g.token == token && g.spender == spender;
    unexpected_approvals(effects, wanted, diffs);
    let mut matching = effects.approvals.iter().filter(|g| wanted(g)).peekable();
    if matching.peek().is_none() {
        diffs.push(Difference::MissingApproval { token, spender });
    }
    for g in matching.filter(|g| g.amount != amount) {
        diffs.push(Difference::ApprovalAmountMismatch {
            token,
            spender,
            expected: amount,
            actual: g.amount,
        });
    }
}

fn check_sign_in(
    expected: &str,
    actual: Option<&str>,
    effects: &Effects,
    diffs: &mut Vec<Difference>,
) {
    diffs.extend(outflows(effects).map(unexpected_outflow));
    unexpected_approvals(effects, |_| false, diffs);
    let same = actual.is_some_and(|a| a.trim().eq_ignore_ascii_case(expected.trim()));
    if !same {
        diffs.push(Difference::DomainMismatch {
            expected: expected.to_owned(),
            actual: actual.map(str::to_owned),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Delta, GrantKind};
    use proptest::prelude::*;

    fn a(b: u8) -> Address {
        Address::repeat_byte(b)
    }
    fn u(n: u64) -> U256 {
        U256::from(n)
    }
    const TOKEN_A: Asset = Asset::Token(Address::repeat_byte(0xA1));
    const TOKEN_B: Asset = Asset::Token(Address::repeat_byte(0xB2));
    const TOKEN_C: Asset = Asset::Token(Address::repeat_byte(0xC3));
    const ALICE: u8 = 0x11;
    const MALLORY: u8 = 0x66;

    fn out(asset: Asset, amount: u64, to: u8) -> Delta {
        Delta {
            asset,
            direction: Direction::Out,
            amount: u(amount),
            counterparty: Some(a(to)),
        }
    }
    fn inflow(asset: Asset, amount: u64) -> Delta {
        Delta {
            asset,
            direction: Direction::In,
            amount: u(amount),
            counterparty: Some(a(0x99)),
        }
    }
    fn fx(deltas: Vec<Delta>) -> Effects {
        Effects {
            deltas,
            ..Effects::default()
        }
    }
    fn grant(token: u8, spender: u8, amount: U256) -> Grant {
        Grant {
            token: a(token),
            spender: a(spender),
            amount,
            kind: GrantKind::Allowance,
        }
    }
    fn run(intent: &Intent, effects: &Effects) -> IntentResult {
        check(intent, effects, None, IntentPolicy::default())
    }
    fn diffs(r: IntentResult) -> Vec<Difference> {
        match r {
            IntentResult::Mismatch { differences } => differences,
            IntentResult::Match => vec![],
        }
    }

    fn send() -> Intent {
        Intent::Send {
            asset: TOKEN_A,
            amount: u(100),
            to: a(ALICE),
        }
    }

    #[test]
    fn send_table() {
        let cases: Vec<(&str, Vec<Delta>, Vec<Difference>)> = vec![
            ("exact", vec![out(TOKEN_A, 100, ALICE)], vec![]),
            (
                "inflow is ignored",
                vec![out(TOKEN_A, 100, ALICE), inflow(TOKEN_B, 5)],
                vec![],
            ),
            (
                "two transfers adding up",
                vec![out(TOKEN_A, 60, ALICE), out(TOKEN_A, 40, ALICE)],
                vec![],
            ),
            (
                "wrong recipient",
                vec![out(TOKEN_A, 100, MALLORY)],
                vec![
                    Difference::UnexpectedOutflow {
                        asset: TOKEN_A,
                        amount: u(100),
                        to: Some(a(MALLORY)),
                    },
                    Difference::MissingOutflow { asset: TOKEN_A },
                ],
            ),
            (
                "extra hidden outflow",
                vec![out(TOKEN_A, 100, ALICE), out(TOKEN_B, 7, MALLORY)],
                vec![Difference::UnexpectedOutflow {
                    asset: TOKEN_B,
                    amount: u(7),
                    to: Some(a(MALLORY)),
                }],
            ),
            (
                "more than intended",
                vec![out(TOKEN_A, 101, ALICE)],
                vec![Difference::AmountMismatch {
                    asset: TOKEN_A,
                    expected: u(100),
                    actual: u(101),
                }],
            ),
            (
                "less than intended",
                vec![out(TOKEN_A, 99, ALICE)],
                vec![Difference::AmountMismatch {
                    asset: TOKEN_A,
                    expected: u(100),
                    actual: u(99),
                }],
            ),
            (
                "nothing moves",
                vec![],
                vec![Difference::MissingOutflow { asset: TOKEN_A }],
            ),
            (
                "unknown recipient",
                vec![Delta {
                    counterparty: None,
                    ..out(TOKEN_A, 100, ALICE)
                }],
                vec![
                    Difference::UnexpectedOutflow {
                        asset: TOKEN_A,
                        amount: u(100),
                        to: None,
                    },
                    Difference::MissingOutflow { asset: TOKEN_A },
                ],
            ),
        ];
        for (name, deltas, want) in cases {
            assert_eq!(diffs(run(&send(), &fx(deltas))), want, "{name}");
        }
    }

    #[test]
    fn native_send_matches_on_native_asset() {
        let intent = Intent::Send {
            asset: Asset::Native,
            amount: u(5),
            to: a(ALICE),
        };
        assert_eq!(
            run(&intent, &fx(vec![out(Asset::Native, 5, ALICE)])),
            IntentResult::Match
        );
        assert_ne!(
            run(&intent, &fx(vec![out(TOKEN_A, 5, ALICE)])),
            IntentResult::Match
        );
    }

    #[test]
    fn send_with_hidden_approval_mismatches() {
        let mut effects = fx(vec![out(TOKEN_A, 100, ALICE)]);
        effects.approvals.push(grant(0xA1, MALLORY, U256::MAX));
        assert_eq!(
            diffs(run(&send(), &effects)),
            vec![Difference::UnexpectedApproval {
                token: a(0xA1),
                spender: a(MALLORY),
                amount: U256::MAX
            }]
        );
    }

    fn swap(min_out: Option<u64>) -> Intent {
        Intent::Swap {
            asset_in: TOKEN_A,
            amount_in: u(1000),
            asset_out: TOKEN_B,
            min_out: min_out.map(u),
        }
    }

    type SwapCase = (&'static str, Option<u64>, Vec<Delta>, Vec<Difference>);

    #[test]
    fn swap_table() {
        let good = vec![out(TOKEN_A, 1000, 0x50), inflow(TOKEN_B, 990)];
        let cases: Vec<SwapCase> = vec![
            ("ok without min", None, good.clone(), vec![]),
            ("ok at min", Some(990), good.clone(), vec![]),
            (
                "below user min",
                Some(991),
                good.clone(),
                vec![Difference::OutputBelowMinimum {
                    min: u(991),
                    actual: u(990),
                }],
            ),
            (
                "spends more",
                None,
                vec![out(TOKEN_A, 1001, 0x50), inflow(TOKEN_B, 990)],
                vec![Difference::AmountInExceeded {
                    asset: TOKEN_A,
                    max: u(1000),
                    actual: u(1001),
                }],
            ),
            (
                "spends less is fine",
                None,
                vec![out(TOKEN_A, 400, 0x50), inflow(TOKEN_B, 390)],
                vec![],
            ),
            (
                "wrong token out",
                None,
                vec![out(TOKEN_A, 1000, 0x50), inflow(TOKEN_C, 990)],
                vec![Difference::MissingInflow { asset: TOKEN_B }],
            ),
            (
                "nothing back",
                None,
                vec![out(TOKEN_A, 1000, 0x50)],
                vec![Difference::MissingInflow { asset: TOKEN_B }],
            ),
            (
                "second token leaves",
                None,
                vec![
                    out(TOKEN_A, 1000, 0x50),
                    out(TOKEN_C, 3, MALLORY),
                    inflow(TOKEN_B, 990),
                ],
                vec![Difference::UnexpectedOutflow {
                    asset: TOKEN_C,
                    amount: u(3),
                    to: Some(a(MALLORY)),
                }],
            ),
            (
                "input never leaves",
                None,
                vec![inflow(TOKEN_B, 990)],
                vec![Difference::MissingOutflow { asset: TOKEN_A }],
            ),
        ];
        for (name, min_out, deltas, want) in cases {
            assert_eq!(diffs(run(&swap(min_out), &fx(deltas))), want, "{name}");
        }
    }

    #[test]
    fn swap_slippage_cap_table() {
        // Simulated output 10_000, default cap 100 bps: floor is 9_900.
        let run_with = |tx_min: Option<u64>, user_min: Option<u64>, cap: u16| {
            let mut effects = fx(vec![out(TOKEN_A, 1000, 0x50), inflow(TOKEN_B, 10_000)]);
            effects.swap_min_out = tx_min.map(u);
            check(
                &swap(user_min),
                &effects,
                None,
                IntentPolicy {
                    max_slippage_bps: cap,
                },
            )
        };
        assert_eq!(run_with(Some(9_900), None, 100), IntentResult::Match);
        assert_eq!(run_with(Some(10_000), None, 100), IntentResult::Match);
        assert_eq!(run_with(None, None, 100), IntentResult::Match);
        assert_eq!(
            diffs(run_with(Some(9_899), None, 100)),
            vec![Difference::SlippageTooLoose {
                max_bps: 100,
                tx_min: u(9_899),
                floor: u(9_900)
            }]
        );
        assert_eq!(
            diffs(run_with(Some(0), None, 100)),
            vec![Difference::SlippageTooLoose {
                max_bps: 100,
                tx_min: u(0),
                floor: u(9_900)
            }]
        );
        // A floor equal to the user's minimum is the user's own limit, not one below it.
        assert_eq!(run_with(Some(9_960), Some(9_960), 100), IntentResult::Match);
        assert_eq!(run_with(Some(9_500), None, 500), IntentResult::Match);
        assert_eq!(run_with(Some(0), None, 10_000), IntentResult::Match);
        assert_eq!(
            diffs(run_with(Some(9_950), Some(9_960), 100)),
            vec![Difference::MinOutBelowUserMin {
                user_min: u(9_960),
                tx_min: u(9_950)
            }]
        );
    }

    #[test]
    fn approve_table() {
        let intent = Intent::Approve {
            token: a(0xA1),
            spender: a(0x50),
            amount: u(500),
        };
        let with = |approvals: Vec<Grant>, deltas: Vec<Delta>| Effects {
            approvals,
            deltas,
            ..Effects::default()
        };
        assert_eq!(
            run(&intent, &with(vec![grant(0xA1, 0x50, u(500))], vec![])),
            IntentResult::Match
        );
        assert_eq!(
            diffs(run(
                &intent,
                &with(vec![grant(0xA1, 0x50, U256::MAX)], vec![])
            )),
            vec![Difference::ApprovalAmountMismatch {
                token: a(0xA1),
                spender: a(0x50),
                expected: u(500),
                actual: U256::MAX
            }]
        );
        assert_eq!(
            diffs(run(&intent, &with(vec![], vec![]))),
            vec![Difference::MissingApproval {
                token: a(0xA1),
                spender: a(0x50)
            }]
        );
        assert_eq!(
            diffs(run(
                &intent,
                &with(
                    vec![grant(0xA1, 0x50, u(500)), grant(0xA1, MALLORY, u(1))],
                    vec![]
                )
            )),
            vec![Difference::UnexpectedApproval {
                token: a(0xA1),
                spender: a(MALLORY),
                amount: u(1)
            }]
        );
        assert_eq!(
            diffs(run(
                &intent,
                &with(
                    vec![grant(0xA1, 0x50, u(500))],
                    vec![out(TOKEN_A, 9, MALLORY)]
                )
            )),
            vec![Difference::UnexpectedOutflow {
                asset: TOKEN_A,
                amount: u(9),
                to: Some(a(MALLORY))
            }]
        );
    }

    #[test]
    fn sign_in_table() {
        let intent = Intent::SignIn {
            domain: "app.example.com".into(),
        };
        let none = Effects::default();
        let go = |domain: Option<&str>, effects: &Effects| {
            check(&intent, effects, domain, IntentPolicy::default())
        };
        assert_eq!(go(Some("app.example.com"), &none), IntentResult::Match);
        assert_eq!(go(Some(" APP.example.com "), &none), IntentResult::Match);
        assert_eq!(
            diffs(go(Some("app.examp1e.com"), &none)),
            vec![Difference::DomainMismatch {
                expected: "app.example.com".into(),
                actual: Some("app.examp1e.com".into())
            }]
        );
        assert_eq!(
            diffs(go(None, &none)),
            vec![Difference::DomainMismatch {
                expected: "app.example.com".into(),
                actual: None
            }]
        );
        assert_eq!(
            diffs(go(
                Some("app.example.com"),
                &fx(vec![out(TOKEN_A, 1, MALLORY)])
            ))
            .len(),
            1
        );
    }

    #[test]
    fn other_matches_anything() {
        assert_eq!(
            run(&Intent::Other, &fx(vec![out(TOKEN_A, 1, MALLORY)])),
            IntentResult::Match
        );
    }

    #[test]
    fn bps_of_edge_cases() {
        assert_eq!(bps_of(U256::MAX, 0), U256::ZERO);
        assert_eq!(bps_of(U256::MAX, 10_000), U256::MAX);
        assert_eq!(bps_of(u(10_000), 100), u(100));
        assert_eq!(bps_of(u(9_999), 100), u(99));
    }

    proptest! {
        #[test]
        fn exact_send_always_matches(amount in 1u64.., to in any::<[u8; 20]>()) {
            let to = Address::from(to);
            let intent = Intent::Send { asset: TOKEN_A, amount: u(amount), to };
            let effects = fx(vec![Delta { counterparty: Some(to), ..out(TOKEN_A, amount, 0) }]);
            prop_assert_eq!(run(&intent, &effects), IntentResult::Match);
        }

        #[test]
        fn any_other_recipient_never_matches(amount in 1u64.., to in any::<[u8; 20]>(), other in any::<[u8; 20]>()) {
            prop_assume!(to != other);
            let intent = Intent::Send { asset: TOKEN_A, amount: u(amount), to: Address::from(to) };
            let effects = fx(vec![Delta { counterparty: Some(Address::from(other)), ..out(TOKEN_A, amount, 0) }]);
            prop_assert_ne!(run(&intent, &effects), IntentResult::Match);
        }

        #[test]
        fn bps_of_matches_wide_arithmetic(value in any::<u128>(), bps in 0u16..=10_000) {
            let wide = (U256::from(value) * U256::from(bps)) / U256::from(10_000u16);
            prop_assert_eq!(bps_of(U256::from(value), bps), wide);
        }

        #[test]
        fn bps_of_never_exceeds_value_and_is_monotonic(value in any::<[u64; 4]>(), a in 0u16..=10_000, b in 0u16..=10_000) {
            let v = U256::from_limbs(value);
            let (lo, hi) = (a.min(b), a.max(b));
            prop_assert!(bps_of(v, hi) <= v);
            prop_assert!(bps_of(v, lo) <= bps_of(v, hi));
        }

        #[test]
        fn swap_floor_boundary(out_amount in 10_000u64..u64::MAX, cap in 0u16..=10_000) {
            let received = u(out_amount);
            let floor = received - bps_of(received, cap);
            let mut effects = fx(vec![out(TOKEN_A, 1000, 0x50), inflow(TOKEN_B, out_amount)]);
            let policy = IntentPolicy { max_slippage_bps: cap };
            effects.swap_min_out = Some(floor);
            prop_assert_eq!(check(&swap(None), &effects, None, policy), IntentResult::Match);
            if floor > U256::ZERO {
                effects.swap_min_out = Some(floor - U256::from(1u8));
                prop_assert_ne!(check(&swap(None), &effects, None, policy), IntentResult::Match);
            }
        }
    }
}
