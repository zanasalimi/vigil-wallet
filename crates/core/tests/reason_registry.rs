//! The registry in `docs/api/contracts.md`, written out independently of the code under test.

#![allow(
    clippy::unwrap_used,
    reason = "helpers outside #[test] functions should fail the test on any read error"
)]

use std::path::Path;

use vigil_core::reason::{Level, ReasonCode};

const REFUSED: &[&str] = &[
    "eth_sign_unsupported",
    "binary_message",
    "hash_shaped_message",
    "empty_message",
    "unsupported_typed_data",
    "domain_chain_mismatch",
    "domain_incomplete",
    "domain_unexpected_field",
    "chain_id_mismatch",
    "unknown_chain",
    "pre_eip155",
    "eip7702_not_allowed",
    "unsupported_transaction_type",
    "safe_delegatecall",
    "malformed_input",
    "input_too_large",
    "request_expired",
    "reserved_name",
    "vault_request_external",
    "safe_not_paired",
    "replacement_attempts",
    "account_reserved",
    "not_vault_owner",
    "wallet_not_listed",
    "watch_only",
];
const RED: &[&str] = &[
    "spender_is_eoa",
    "hidden_transfer",
    "order_no_payment",
    "overlay_detected",
    "implementation_changed",
    "verifying_contract_lookalike",
    "safe_admin_call",
    "delay_config_change",
    "fee_absurd",
    "gas_limit_absurd",
    "vault_wrong_chain",
    "nested_too_deep",
    "non_canonical_calldata",
    "intent_mismatch",
    "phishing_domain",
    "phishing_address",
    "hack_flag_red",
    "too_many_parties",
    "permit2_nonce_unverified",
];
const CAUTION: &[&str] = &[
    "unlimited_approval",
    "far_expiry",
    "approval_for_all",
    "no_slippage_protection",
    "recipient_not_sender",
    "offchain_order",
    "contract_signature",
    "intent_unsure",
    "intent_changed",
    "risk_incomplete",
    "unknown_calldata",
    "contract_creation",
    "unknown_verifying_contract",
    "eip7702_delegation",
    "eip7702_any_chain",
    "unverified_contract",
    "unknown_token_outflow",
    "spender_unknown",
    "spender_young",
    "upgradeable_contract",
    "env_opcode_on_value_path",
    "hack_flag_caution",
    "address_lookalike",
    "clipboard_mismatch",
    "control_characters",
    "idn_domain",
    "recipient_name_changed",
    "recipient_is_contract",
    "recipient_delegated",
    "sources_disagree",
    "replaces_pending",
    "dapp_domain_unconfirmed",
    "contract_call",
    "personal_message",
    "delta_mismatch",
    "verdict_unavailable",
    "simulation_failed",
    "simulation_reverted",
    "delay_bypass",
    "guardian_topup_over_cap",
];
const APP: &[&str] = &[
    "address_lookalike",
    "clipboard_mismatch",
    "control_characters",
    "idn_domain",
    "recipient_name_changed",
    "recipient_is_contract",
    "recipient_delegated",
    "sources_disagree",
    "replaces_pending",
    "dapp_domain_unconfirmed",
    "overlay_detected",
    "implementation_changed",
    "intent_changed",
    "spender_is_eoa",
];
const POLICY: &[&str] = &[
    "contract_call",
    "personal_message",
    "verdict_unavailable",
    "simulation_failed",
    "simulation_reverted",
    "delta_mismatch",
];

#[test]
fn every_wire_name_has_the_registered_level() {
    for (names, level) in [
        (REFUSED, Level::Refused),
        (RED, Level::Red),
        (CAUTION, Level::Caution),
    ] {
        for name in names {
            let code = ReasonCode::from_wire(name).unwrap_or_else(|| panic!("{name} missing"));
            assert_eq!(code.level(), level, "{name}");
            assert_eq!(code.as_str(), *name);
        }
    }
}

#[test]
fn the_enum_holds_exactly_the_registry() {
    assert_eq!(
        ReasonCode::ALL.len(),
        REFUSED.len() + RED.len() + CAUTION.len()
    );
    let mut names: Vec<_> = ReasonCode::ALL.iter().map(|c| c.as_str()).collect();
    names.sort_unstable();
    names.dedup();
    assert_eq!(names.len(), ReasonCode::ALL.len(), "wire names are unique");
}

#[test]
fn only_the_listed_codes_are_raised_by_the_app() {
    for code in ReasonCode::ALL {
        assert_eq!(code.raised_by_app(), APP.contains(&code.as_str()), "{code}");
    }
}

#[test]
fn policy_codes_are_exactly_the_ones_the_contract_lists() {
    for code in ReasonCode::ALL {
        assert_eq!(code.is_policy(), POLICY.contains(&code.as_str()), "{code}");
    }
}

#[test]
fn refusals_are_the_refused_level() {
    for code in ReasonCode::ALL {
        assert_eq!(
            code.is_refusal(),
            REFUSED.contains(&code.as_str()),
            "{code}"
        );
    }
}

#[test]
fn an_unknown_wire_name_blocks() {
    assert_eq!(ReasonCode::from_wire("brand_new_code"), None);
    assert_eq!(ReasonCode::level_of_wire("brand_new_code"), Level::Refused);
    assert_eq!(ReasonCode::level_of_wire(""), Level::Refused);
    assert_eq!(ReasonCode::level_of_wire("far_expiry"), Level::Caution);
}

#[test]
fn levels_order_by_severity() {
    assert!(Level::Caution < Level::Red && Level::Red < Level::Refused);
    assert!(!Level::Caution.blocks() && Level::Red.blocks() && Level::Refused.blocks());
}

#[test]
fn a_code_displays_as_its_wire_name() {
    for code in ReasonCode::ALL {
        assert_eq!(code.to_string(), code.as_str());
    }
}

/// Names that left the registry. A wire name is never reused, so none of these may return.
const RETIRED: &[&str] = &[
    "typed_data_disabled",
    "invalid_uri",
    "scheme_not_allowed",
    "safe_refund_params",
    "qr_function_call",
    "url_in_text",
    "token_symbol_mismatch",
    "vault_state_unverified",
];

#[test]
fn a_retired_name_never_comes_back() {
    for name in RETIRED {
        assert_eq!(ReasonCode::from_wire(name), None, "{name} was retired");
    }
}

/// Sources that could raise a code, with comments and unit tests removed. The registry, its
/// sentences, mirrors and lookup tables name every code without raising any, so they are left
/// out.
fn raising_sources(dir: &Path, out: &mut String) {
    const NAMES_ONLY: &[&str] = &[
        "core/src/reason.rs",
        "core/src/policy/text.rs",
        "core-ffi/src/policy/reason.rs",
        "mobile/src/copy",
        "mobile/src/signing/reasons.ts",
        "/ReasonCode.",
        "/Copy.",
        "/CoreKeysAdapter.",
    ];
    const NOT_PRODUCT: &[&str] = &[
        "node_modules",
        "build",
        "test",
        "tests",
        "Tests",
        "androidTest",
    ];
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let slashed = path.to_string_lossy().replace('\\', "/");
        if NAMES_ONLY.iter().any(|skip| slashed.contains(skip)) {
            continue;
        }
        if path.is_dir() {
            if !NOT_PRODUCT.contains(&name.as_str()) {
                raising_sources(&path, out);
            }
            continue;
        }
        let source = [".rs", ".ts", ".tsx", ".kt", ".swift"]
            .iter()
            .any(|ext| name.ends_with(ext));
        if !source || name.contains(".test.") {
            continue;
        }
        for line in std::fs::read_to_string(&path).unwrap().lines() {
            if line.starts_with("mod tests") {
                break;
            }
            if !line.trim_start().starts_with("//") {
                out.push_str(line);
                out.push('\n');
            }
        }
    }
}

/// Whether `text` holds `path` not followed by more of a longer identifier.
fn names(text: &str, path: &str) -> bool {
    text.match_indices(path).any(|(at, _)| {
        !text[at + path.len()..].starts_with(|c: char| c.is_alphanumeric() || c == '_')
    })
}

/// A code is raised either by Rust, which names the variant, or by the app, which writes the
/// wire name. A code with neither is a warning nobody can ever be shown.
#[test]
fn every_code_has_something_that_raises_it() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut sources = String::new();
    for krate in std::fs::read_dir(root.join("crates")).unwrap() {
        raising_sources(&krate.unwrap().path().join("src"), &mut sources);
    }
    for dir in ["apps/mobile/src", "apps/mobile/modules/signer"] {
        raising_sources(&root.join(dir), &mut sources);
    }
    let unraised: Vec<&str> = ReasonCode::ALL
        .iter()
        .filter(|code| {
            let variant = format!("{code:?}");
            let in_rust = ["R::", "ReasonCode::"]
                .iter()
                .any(|prefix| names(&sources, &format!("{prefix}{variant}")));
            let wire = code.as_str();
            let in_app =
                sources.contains(&format!("'{wire}'")) || sources.contains(&format!("\"{wire}\""));
            !(in_rust || in_app)
        })
        .map(|code| code.as_str())
        .collect();
    assert_eq!(unraised, Vec::<&str>::new());
}
