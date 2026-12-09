#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    clippy::type_complexity,
    reason = "test code asserts by panicking"
)]

//! The signing digest and the confirmation digest.

mod common;
mod policy_support;

use alloy_primitives::{U256, hex};
use policy_support::*;
use serde_json::json;
use sha2::{Digest, Sha256};
use vigil_core::policy::{
    Amount, Asset, Intent, IntentResult, PolicyOutcome, Prepared, ReasonCode as R, Requester,
    Severity, SignError, SignRequest, Signer, SimulationStatus, SummaryKind, SummaryLine,
    confirm_digest, signing_digest,
};

#[test]
fn signing_digest_matches_published_vectors() {
    let cases = [
        (
            SignRequest::Transaction {
                signer: SIGNER,
                chain_id: 1,
                tx: vec![1, 2, 3],
            },
            "c134724c529cb86991cff4f780732a2d97606e89b2f22428a6a4e4512544b33c",
        ),
        (
            SignRequest::PersonalMessage {
                signer: SIGNER,
                chain_id: 11_155_111,
                message: b"hello".to_vec(),
            },
            "4d877e42df40825fce6a2339aff3b6f30a1280f3a1579b845a9729f8c04b9a27",
        ),
        (
            SignRequest::TypedData {
                signer: SIGNER,
                chain_id: 137,
                json: b"{}".to_vec(),
            },
            "cf7c27d30c3efa4b2479cc42b0a8c8e181596c543538e6c5bd5cc5ad2cb82a8c",
        ),
    ];
    for (request, expected) in cases {
        assert_eq!(hex::encode(signing_digest(&request)), expected);
    }
}

#[test]
fn signing_digest_binds_kind_chain_and_bytes_but_not_the_signer() {
    let tx = |signer, chain_id, bytes: &[u8]| SignRequest::Transaction {
        signer,
        chain_id,
        tx: bytes.to_vec(),
    };
    let base = signing_digest(&tx(SIGNER, 1, b"abc"));
    assert_ne!(base, signing_digest(&tx(SIGNER, 2, b"abc")));
    assert_ne!(base, signing_digest(&tx(SIGNER, 1, b"abd")));
    let message = SignRequest::PersonalMessage {
        signer: SIGNER,
        chain_id: 1,
        message: b"abc".to_vec(),
    };
    let typed = SignRequest::TypedData {
        signer: SIGNER,
        chain_id: 1,
        json: b"abc".to_vec(),
    };
    assert_ne!(base, signing_digest(&message));
    assert_ne!(signing_digest(&message), signing_digest(&typed));
    // The server computes the digest without knowing which key signs.
    assert_eq!(
        base,
        signing_digest(&tx(Signer::Imported { slot: 3 }, 1, b"abc"))
    );
}

fn allowed() -> Prepared {
    let (request, verdict) = matching_native(10_000_000_000_000_000);
    run(&request, &[verdict], &context()).unwrap()
}

#[test]
fn prepare_returns_both_digests() {
    let p = allowed();
    assert_eq!(
        p.digest,
        signing_digest(&native_send(10_000_000_000_000_000))
    );
    assert_eq!(
        p.confirm_digest,
        confirm_digest(&p.digest, &p.summary, &p.outcome)
    );
    assert_ne!(p.digest, p.confirm_digest);
}

#[test]
fn preparing_twice_gives_the_same_confirmation() {
    assert_eq!(allowed().confirm_digest, allowed().confirm_digest);
}

#[test]
fn the_confirmation_binds_the_signing_digest() {
    let p = allowed();
    let mut other = p.digest;
    other[0] ^= 1;
    assert_ne!(
        confirm_digest(&other, &p.summary, &p.outcome),
        p.confirm_digest
    );
}

fn changed(p: &Prepared, edit: impl FnOnce(&mut Prepared)) -> [u8; 32] {
    let mut copy = p.clone();
    edit(&mut copy);
    confirm_digest(&copy.digest, &copy.summary, &copy.outcome)
}

fn amount(raw: &str) -> Amount {
    Amount {
        asset: Asset::Native,
        raw: raw.into(),
        display: None,
        metadata_verified: true,
    }
}

#[test]
fn every_field_of_the_sheet_changes_the_confirmation() {
    let p = allowed();
    let base = p.confirm_digest;
    let token = USDC;
    let edits: Vec<(&str, Box<dyn Fn(&mut Prepared)>)> = vec![
        (
            "kind",
            Box::new(|p| p.summary.kind = SummaryKind::TypedData),
        ),
        (
            "requester",
            Box::new(|p| {
                p.summary.requester = Requester::Dapp {
                    domain: "a.org".into(),
                }
            }),
        ),
        (
            "signer",
            Box::new(|p| p.summary.signer = Signer::Imported { slot: 0 }),
        ),
        (
            "signer index",
            Box::new(|p| p.summary.signer = Signer::Derived { index: 1 }),
        ),
        ("from", Box::new(|p| p.summary.from = BOB)),
        ("chain id", Box::new(|p| p.summary.chain_id += 1)),
        ("chain name", Box::new(|p| p.summary.chain_name.push('!'))),
        ("transaction", Box::new(|p| p.summary.transaction = None)),
        (
            "message",
            Box::new(|p| p.summary.message = Some(String::new())),
        ),
        (
            "line",
            Box::new(|p| {
                p.summary.lines.push(SummaryLine {
                    severity: Severity::Info,
                    reason: None,
                    text: String::new(),
                })
            }),
        ),
        (
            "line severity",
            Box::new(|p| {
                p.summary.lines.push(SummaryLine {
                    severity: Severity::Red,
                    reason: None,
                    text: String::new(),
                })
            }),
        ),
        ("simulation", Box::new(|p| p.summary.simulation = None)),
        (
            "outcome",
            Box::new(|p| {
                p.outcome = PolicyOutcome::Caution {
                    reasons: vec![R::VerdictUnavailable],
                }
            }),
        ),
        (
            "outcome level",
            Box::new(|p| {
                p.outcome = PolicyOutcome::Blocked {
                    reasons: vec![R::VerdictUnavailable],
                }
            }),
        ),
        (
            "tx to",
            Box::new(|p| p.summary.transaction.as_mut().unwrap().to = Some(token)),
        ),
        (
            "tx value",
            Box::new(|p| p.summary.transaction.as_mut().unwrap().value = amount("6")),
        ),
        (
            "tx data",
            Box::new(|p| p.summary.transaction.as_mut().unwrap().data = vec![1]),
        ),
        (
            "tx nonce",
            Box::new(|p| p.summary.transaction.as_mut().unwrap().nonce += 1),
        ),
        (
            "tx gas limit",
            Box::new(|p| p.summary.transaction.as_mut().unwrap().gas_limit += 1),
        ),
        (
            "tx max fee",
            Box::new(|p| {
                p.summary.transaction.as_mut().unwrap().max_fee_per_gas += U256::from(1u8)
            }),
        ),
        (
            "tx priority fee",
            Box::new(|p| {
                p.summary
                    .transaction
                    .as_mut()
                    .unwrap()
                    .max_priority_fee_per_gas = None
            }),
        ),
        (
            "tx fee cap",
            Box::new(|p| p.summary.transaction.as_mut().unwrap().fee_cap = amount("1")),
        ),
        (
            "tx l1 estimate",
            Box::new(|p| {
                p.summary.transaction.as_mut().unwrap().l1_fee_estimate = Some(amount("1"))
            }),
        ),
        (
            "tx transfer",
            Box::new(|p| {
                p.summary.transaction.as_mut().unwrap().transfer =
                    Some(vigil_core::policy::TokenTransfer {
                        recipient: BOB,
                        amount: amount("1"),
                    })
            }),
        ),
        (
            "sim status",
            Box::new(|p| p.summary.simulation.as_mut().unwrap().status = SimulationStatus::Failed),
        ),
        (
            "sim revert reason",
            Box::new(|p| {
                p.summary.simulation.as_mut().unwrap().status =
                    SimulationStatus::Reverted { reason: None }
            }),
        ),
        (
            "sim delta",
            Box::new(|p| {
                p.summary.simulation.as_mut().unwrap().deltas[0]
                    .raw
                    .push('0')
            }),
        ),
        (
            "sim delta metadata check",
            Box::new(|p| {
                let delta = &mut p.summary.simulation.as_mut().unwrap().deltas[0];
                delta.metadata_verified = !delta.metadata_verified;
            }),
        ),
        (
            "sim delta display",
            Box::new(|p| p.summary.simulation.as_mut().unwrap().deltas[0].display = None),
        ),
        (
            "sim gas",
            Box::new(|p| p.summary.simulation.as_mut().unwrap().gas_used += 1),
        ),
        (
            "sim block",
            Box::new(|p| p.summary.simulation.as_mut().unwrap().block_number += 1),
        ),
        (
            "sim expiry",
            Box::new(|p| p.summary.simulation.as_mut().unwrap().expires_at += 1),
        ),
        (
            "intent",
            Box::new(|p| p.summary.intent = Some(Intent::SignIn)),
        ),
        (
            "intent status",
            Box::new(|p| p.summary.intent_status = Some(IntentResult::Mismatch)),
        ),
    ];
    for (name, edit) in edits {
        assert_ne!(changed(&p, edit), base, "{name}");
    }
}

#[test]
fn an_approval_change_in_the_simulation_changes_the_confirmation() {
    use vigil_core::policy::{ApprovalChange, ApprovalStandard};
    let p = allowed();
    let approval = |standard, unlimited, granted| ApprovalChange {
        standard,
        token: USDC,
        spender: BOB,
        token_id: None,
        amount: None,
        unlimited,
        granted,
    };
    let base = ApprovalChange {
        amount: Some(amount("1")),
        token_id: Some(U256::from(1u8)),
        ..approval(ApprovalStandard::Erc20, false, true)
    };
    let digest_with = |a: ApprovalChange| {
        changed(&p, |p| {
            p.summary.simulation.as_mut().unwrap().approvals = vec![a]
        })
    };
    let reference = digest_with(base.clone());
    let variants = [
        ApprovalChange {
            standard: ApprovalStandard::Erc721,
            ..base.clone()
        },
        ApprovalChange {
            standard: ApprovalStandard::Erc721All,
            ..base.clone()
        },
        ApprovalChange {
            standard: ApprovalStandard::Erc1155All,
            ..base.clone()
        },
        ApprovalChange {
            standard: ApprovalStandard::Permit2,
            ..base.clone()
        },
        ApprovalChange {
            token: BOB,
            ..base.clone()
        },
        ApprovalChange {
            spender: USDC,
            ..base.clone()
        },
        ApprovalChange {
            token_id: None,
            ..base.clone()
        },
        ApprovalChange {
            amount: None,
            ..base.clone()
        },
        ApprovalChange {
            unlimited: true,
            ..base.clone()
        },
        ApprovalChange {
            granted: false,
            ..base.clone()
        },
    ];
    let mut seen = vec![reference];
    for variant in variants {
        let digest = digest_with(variant);
        assert!(!seen.contains(&digest));
        seen.push(digest);
    }
}

#[test]
fn asset_kinds_are_distinguished_in_the_encoding() {
    let p = allowed();
    let with = |asset: Asset| {
        changed(&p, |p| {
            p.summary.transaction.as_mut().unwrap().value = Amount {
                asset,
                raw: "5".into(),
                display: None,
                metadata_verified: true,
            }
        })
    };
    let token = USDC;
    let id = U256::from(7u8);
    let digests = [
        with(Asset::Native),
        with(Asset::Erc20 { token }),
        with(Asset::Erc721 {
            token,
            token_id: id,
        }),
        with(Asset::Erc1155 {
            token,
            token_id: id,
        }),
        with(Asset::Erc721 {
            token,
            token_id: U256::from(8u8),
        }),
        with(Asset::Erc721 {
            token: BOB,
            token_id: id,
        }),
    ];
    for (i, a) in digests.iter().enumerate() {
        for b in &digests[i + 1..] {
            assert_ne!(a, b);
        }
    }
}

#[test]
fn the_confirmation_is_defined_over_a_length_prefixed_encoding() {
    // Moving text between two adjacent fields must not give the same bytes.
    let p = allowed();
    let a = changed(&p, |p| {
        p.summary.chain_name = "ab".into();
        p.summary.message = Some("c".into());
    });
    let b = changed(&p, |p| {
        p.summary.chain_name = "a".into();
        p.summary.message = Some("bc".into());
    });
    assert_ne!(a, b);
}

fn line(severity: Severity, reason: Option<R>, text: &str) -> SummaryLine {
    SummaryLine {
        severity,
        reason,
        text: text.into(),
    }
}

#[test]
fn the_content_of_a_line_changes_the_confirmation_not_just_how_many_there_are() {
    let mut p = allowed();
    p.summary.lines = vec![line(Severity::Info, None, "one")];
    let base = changed(&p, |_| {});
    let edits: Vec<(&str, SummaryLine)> = vec![
        ("text", line(Severity::Info, None, "two")),
        ("severity", line(Severity::Caution, None, "one")),
        (
            "reason",
            line(Severity::Info, Some(R::UnknownCalldata), "one"),
        ),
    ];
    for (name, replacement) in edits {
        let digest = changed(&p, |p| p.summary.lines = vec![replacement]);
        assert_ne!(digest, base, "{name}");
    }
    let with_reason = changed(&p, |p| {
        p.summary.lines = vec![line(Severity::Info, Some(R::UnknownCalldata), "one")]
    });
    let other_reason = changed(&p, |p| {
        p.summary.lines = vec![line(Severity::Info, Some(R::HiddenTransfer), "one")]
    });
    assert_ne!(with_reason, other_reason);
}

#[test]
fn text_that_looks_like_the_next_line_cannot_stand_in_for_it() {
    // Without lengths, two lines "a" and "b" encode to the same bytes as one line "a  b".
    let p = allowed();
    let two = changed(&p, |p| {
        p.summary.lines = vec![
            line(Severity::Info, None, "a"),
            line(Severity::Info, None, "b"),
        ]
    });
    let one = changed(&p, |p| {
        p.summary.lines = vec![line(Severity::Info, None, "a  b")]
    });
    assert_ne!(two, one);
}

#[test]
fn a_confirmation_that_differs_in_several_bytes_is_still_refused() {
    let p = allowed();
    // Flipping two bytes by the same amount cancels out in a plain xor of the differences.
    let mut forged = p.confirm_digest;
    forged[0] ^= 1;
    forged[1] ^= 1;
    assert_eq!(p.authorise(&forged), Err(SignError::ConfirmationInvalid));
    assert_eq!(p.authorise(&p.confirm_digest), Ok(()));
}

#[test]
fn the_reasons_and_level_of_the_outcome_change_the_confirmation() {
    let p = allowed();
    let outcomes = [
        PolicyOutcome::Caution {
            reasons: vec![R::UnknownCalldata],
        },
        PolicyOutcome::Caution {
            reasons: vec![R::HiddenTransfer],
        },
        PolicyOutcome::Caution {
            reasons: vec![R::UnknownCalldata, R::HiddenTransfer],
        },
        PolicyOutcome::Caution {
            reasons: vec![R::HiddenTransfer, R::UnknownCalldata],
        },
        PolicyOutcome::Blocked {
            reasons: vec![R::UnknownCalldata],
        },
    ];
    let digests: Vec<[u8; 32]> = outcomes
        .iter()
        .map(|o| changed(&p, |p| p.outcome = o.clone()))
        .collect();
    for (i, a) in digests.iter().enumerate() {
        for b in digests.iter().skip(i + 1) {
            assert_ne!(a, b);
        }
    }
}

#[test]
fn the_confirmation_formula_is_domain_separated() {
    let p = allowed();
    // The pre-image is not reproducible without the encoding, but it is a hash of three
    // parts, none of which is the bare signing digest.
    let bare = Sha256::digest(p.digest);
    assert_ne!(p.confirm_digest.as_slice(), bare.as_slice());
}

#[test]
fn sign_accepts_only_the_exact_confirmation() {
    let p = allowed();
    assert_eq!(p.authorise(&p.confirm_digest), Ok(()));
    let mut wrong = p.confirm_digest;
    wrong[31] ^= 1;
    assert_eq!(p.authorise(&wrong), Err(SignError::ConfirmationInvalid));
    assert_eq!(p.authorise(&[]), Err(SignError::ConfirmationInvalid));
    assert_eq!(
        p.authorise(&p.confirm_digest[..31]),
        Err(SignError::ConfirmationInvalid)
    );
    let mut longer = p.confirm_digest.to_vec();
    longer.push(0);
    assert_eq!(p.authorise(&longer), Err(SignError::ConfirmationInvalid));
}

#[test]
fn a_confirmation_for_an_expired_verdict_is_no_longer_valid() {
    let (request, verdict) = matching_native(5);
    let before = run(&request, std::slice::from_ref(&verdict), &context()).unwrap();
    // The same inputs a minute later: the verdict has expired, so the sheet differs.
    let later = vigil_core::policy::prepare(&vigil_core::policy::PrepareInputs {
        request: &request,
        verdicts: &[verdict, clean_target(BOB)],
        context: &context(),
        from: ALICE,
        anchor: &anchor(),
        now: NOW + 60,
    })
    .unwrap();
    assert_eq!(before.outcome, PolicyOutcome::Allowed);
    assert_ne!(later.outcome, PolicyOutcome::Allowed);
    assert_eq!(
        later.authorise(&before.confirm_digest),
        Err(SignError::ConfirmationInvalid)
    );
}

#[test]
fn a_changed_fee_or_context_needs_a_new_confirmation() {
    let (request, verdict) = matching_native(5);
    let first = run(&request, std::slice::from_ref(&verdict), &context()).unwrap();
    let mut ctx = context();
    ctx.l1_fee_estimate = Some(U256::from(1u8));
    let second = run(&request, std::slice::from_ref(&verdict), &ctx).unwrap();
    assert_ne!(first.confirm_digest, second.confirm_digest);
    let risky = with_risk(
        body_for(&request, json!([native_delta("-5")])),
        &["spender_young"],
    );
    let third = run(&request, &[self::verdict(&risky)], &context()).unwrap();
    assert_ne!(first.confirm_digest, third.confirm_digest);
}
