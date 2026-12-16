//! The registry in `docs/api/contracts.md`, written out independently of the code under test.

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
    "typed_data_disabled",
    "invalid_uri",
    "scheme_not_allowed",
    "request_expired",
    "reserved_name",
    "safe_refund_params",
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
    "qr_function_call",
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
    "url_in_text",
    "idn_domain",
    "token_symbol_mismatch",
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
    "vault_state_unverified",
    "guardian_topup_over_cap",
];
const APP: &[&str] = &[
    "address_lookalike",
    "clipboard_mismatch",
    "control_characters",
    "url_in_text",
    "idn_domain",
    "token_symbol_mismatch",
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
    "typed_data_disabled",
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
