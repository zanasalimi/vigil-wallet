#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! The vault functions the TypeScript bindings expose. They are thin over `vigil_core::vault`,
//! so these tests pin the boundary: strict parsing, typed errors and no panic on bad input.

use alloy_primitives::{Address, U256};
use vigil_core::vault::{
    VaultParams as CoreParams, replace_guardian_request_with, vault_plan as core_plan,
};
use vigil_core_ffi::{
    ChainCall, DelayItem, DelayState, Frame, FrameError, SafeOperation, SafeSignature, SafeTx,
    SignError, VaultConfig, VaultError, VaultMove, VaultParams, VaultSnapshot, delay_execute_call,
    delay_item_hash, delay_queue_call, delay_release_request, delay_skip_expired_call,
    frame_moved_vault, guardian_cancel_call, guardian_gas_floor, guardian_topup_cap,
    max_guarded_vaults, max_owned_vaults, moved_vault_config, pad_guardian_addresses, pad_vaults,
    replace_guardian_tx_matching, safe_exec_call, safe_tx_hash, vault_plan, vault_read_calls,
    vault_slots, vault_verify,
};

const OWNER: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const GUARDIAN: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

fn params() -> VaultParams {
    let mut salt = vec![0u8; 32];
    salt[31] = 1;
    VaultParams {
        chain_id: 84_532,
        owner: OWNER.into(),
        guardian: GUARDIAN.into(),
        cooldown_secs: 86_400,
        salt,
    }
}

fn config() -> VaultConfig {
    vault_plan(params()).unwrap().config
}

fn safe_tx(config: &VaultConfig) -> SafeTx {
    SafeTx {
        chain_id: config.chain_id,
        safe: config.safe.clone(),
        to: GUARDIAN.into(),
        value: "5".into(),
        data: vec![],
        operation: SafeOperation::Call,
        nonce: "0".into(),
    }
}

fn item(to: &str) -> DelayItem {
    DelayItem {
        to: to.into(),
        value: "1".into(),
        data: vec![],
        operation: SafeOperation::Call,
    }
}

fn state() -> DelayState {
    DelayState {
        tx_nonce: "2".into(),
        queue_nonce: "4".into(),
        cooldown: 86_400,
        expiration: 604_800,
        head_timestamp: 0,
    }
}

fn refused(error: SignError) -> bool {
    matches!(error, SignError::Refused { .. })
}

#[test]
fn the_plan_has_the_addresses_the_factories_return() {
    let plan = vault_plan(params()).unwrap();
    assert_eq!(
        plan.config.safe,
        "0xB0d543191779654E8149967D62b529be877b36Dc"
    );
    assert_eq!(
        plan.config.delay,
        "0x14D6dD741260822E0A3476459D4E31452b248991"
    );
    assert_eq!(
        plan.config.canceller,
        "0x58810fB7e6126229990ACD213a76dc0cED06Cc89"
    );
    assert_eq!(plan.config.owner, OWNER);
    assert_eq!(plan.gas_reserve, "500000000000000");
}

#[test]
fn a_plan_that_cannot_be_made_says_why() {
    let with = |change: fn(&mut VaultParams)| {
        let mut p = params();
        change(&mut p);
        vault_plan(p).unwrap_err()
    };
    assert_eq!(with(|p| p.chain_id = 1), VaultError::UnsupportedChain);
    assert_eq!(
        with(|p| p.cooldown_secs = 3_600),
        VaultError::CooldownNotAllowed
    );
    assert_eq!(
        with(|p| p.guardian = p.owner.clone()),
        VaultError::SameOwner
    );
    assert_eq!(with(|p| p.salt = vec![1; 31]), VaultError::BadSalt);
    assert_eq!(
        with(|p| p.owner = "not an address".into()),
        VaultError::BadAddress
    );
}

#[test]
fn a_config_with_a_bad_address_is_refused_before_any_read() {
    let mut broken = config();
    broken.safe = "0x12".into();
    assert_eq!(
        vault_read_calls(broken).unwrap_err(),
        VaultError::BadAddress
    );
}

#[test]
fn the_reads_are_sent_to_the_vault_and_a_short_snapshot_does_not_verify() {
    let config = config();
    let calls: Vec<ChainCall> = vault_read_calls(config.clone()).unwrap();
    assert_eq!(calls.len(), 16);
    assert!(calls[0].data.is_empty(), "the first read is eth_getCode");
    let error = vault_verify(config, VaultSnapshot { results: vec![] }).unwrap_err();
    assert!(matches!(
        error,
        VaultError::Mismatch { .. } | VaultError::Internal
    ));
}

#[test]
fn the_safe_hash_is_32_bytes_and_depends_on_every_field() {
    let config = config();
    let base = safe_tx_hash(safe_tx(&config)).unwrap();
    assert_eq!(base.len(), 32);
    let mut other = safe_tx(&config);
    other.nonce = "1".into();
    assert_ne!(safe_tx_hash(other).unwrap(), base);
    let mut other = safe_tx(&config);
    other.operation = SafeOperation::DelegateCall;
    assert_ne!(safe_tx_hash(other).unwrap(), base);
}

#[test]
fn amounts_must_be_plain_decimal_integers() {
    let config = config();
    for bad in ["", "01", "-1", "1.5", "0x10", " 1", "1e3"] {
        let mut tx = safe_tx(&config);
        tx.value = bad.into();
        assert!(refused(safe_tx_hash(tx).unwrap_err()), "{bad:?}");
    }
    let mut tx = safe_tx(&config);
    tx.nonce = "9".repeat(79);
    assert!(refused(safe_tx_hash(tx).unwrap_err()));
}

#[test]
fn an_exec_call_needs_well_formed_signatures() {
    let config = config();
    let short = SafeSignature {
        signer: OWNER.into(),
        signature: vec![0; 64],
    };
    let error = safe_exec_call(safe_tx(&config), vec![OWNER.into()], 1, vec![short]).unwrap_err();
    assert!(refused(error));
    let unsigned = SafeSignature {
        signer: OWNER.into(),
        signature: vec![0; 65],
    };
    let error =
        safe_exec_call(safe_tx(&config), vec![OWNER.into()], 1, vec![unsigned]).unwrap_err();
    assert!(refused(error));
}

#[test]
fn the_delay_item_hash_is_32_bytes() {
    assert_eq!(delay_item_hash(item(GUARDIAN)).unwrap().len(), 32);
}

#[test]
fn queueing_to_the_vault_itself_or_by_delegate_call_is_refused() {
    let config = config();
    let ok = delay_queue_call(config.clone(), item(GUARDIAN)).unwrap();
    assert_eq!(ok.to, config.delay);
    assert!(refused(
        delay_queue_call(config.clone(), item(&config.safe)).unwrap_err()
    ));
    let mut delegate = item(GUARDIAN);
    delegate.operation = SafeOperation::DelegateCall;
    assert!(refused(
        delay_execute_call(config.clone(), delegate).unwrap_err()
    ));
    assert_eq!(
        delay_execute_call(config, item(GUARDIAN)).unwrap().value,
        "0"
    );
}

#[test]
fn the_guardian_can_cancel_only_what_is_queued() {
    let config = config();
    let call = guardian_cancel_call(config.clone(), state(), "4".into()).unwrap();
    assert_eq!(call.to, config.canceller);
    for bad in ["2", "5", "x"] {
        let error = guardian_cancel_call(config.clone(), state(), bad.into()).unwrap_err();
        assert!(refused(error), "{bad}");
    }
}

#[test]
fn an_early_release_needs_something_queued() {
    let config = config();
    let tx = delay_release_request(config.clone(), state(), "0".into(), item(GUARDIAN)).unwrap();
    assert_eq!(tx.safe, config.safe);
    let mut empty = state();
    empty.queue_nonce = "2".into();
    let error =
        delay_release_request(config.clone(), empty, "0".into(), item(GUARDIAN)).unwrap_err();
    assert!(refused(error));
    assert_eq!(
        delay_skip_expired_call(config.clone()).unwrap().to,
        config.delay
    );
}

#[test]
fn the_guardian_floor_is_decimal_text_and_none_when_it_cannot_be_priced() {
    assert_eq!(
        guardian_gas_floor(84_532, "2000000000".into())
            .unwrap()
            .as_deref(),
        Some("900000000000000")
    );
    assert!(
        guardian_gas_floor(1, "2000000000".into())
            .unwrap()
            .is_none()
    );
    assert!(guardian_gas_floor(84_532, "-1".into()).unwrap().is_none());
    assert!(guardian_gas_floor(84_532, "0x10".into()).unwrap().is_none());
}

const NEW_GUARDIAN: &str = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";

/// The owner's proposal, built the way the owner's phone builds it, with a salt of its own choosing.
fn proposal(nonce: u64, fresh: u8) -> SafeTx {
    let owner: Address = OWNER.parse().unwrap();
    let guardian: Address = GUARDIAN.parse().unwrap();
    let plan = core_plan(&CoreParams {
        chain_id: 84_532,
        owner,
        guardian,
        cooldown_secs: 86_400,
        salt: params().salt,
    })
    .unwrap();
    let c = plan.config;
    let built = replace_guardian_request_with(
        &c,
        &[guardian, owner],
        &[c.canceller, c.delay],
        NEW_GUARDIAN.parse().unwrap(),
        U256::from(nonce),
        &[fresh; 32],
    )
    .unwrap();
    SafeTx::from(&built.tx)
}

fn matching(
    owners: Vec<String>,
    modules: Vec<String>,
    new_guardian: &str,
    proposed: SafeTx,
) -> Result<vigil_core_ffi::GuardianReplacement, SignError> {
    replace_guardian_tx_matching(
        config(),
        owners,
        modules,
        new_guardian.into(),
        proposed.nonce.clone(),
        proposed,
    )
}

#[test]
fn a_matching_replacement_comes_with_the_vault_it_leaves_behind() {
    let config = config();
    for fresh in [1, 2] {
        let proposed = proposal(4, fresh);
        let replaced = matching(
            vec![GUARDIAN.into(), OWNER.into()],
            vec![config.canceller.clone(), config.delay.clone()],
            NEW_GUARDIAN,
            proposed.clone(),
        )
        .unwrap();
        assert_eq!(replaced.tx, proposed);
        assert_eq!(replaced.config.guardian, NEW_GUARDIAN);
        assert_eq!(replaced.config.safe, config.safe);
        assert_eq!(replaced.config.delay, config.delay);
        assert_ne!(replaced.config.canceller, config.canceller);
    }
}

#[test]
fn a_changed_proposal_is_refused() {
    let config = config();
    let owners = || vec![GUARDIAN.to_string(), OWNER.to_string()];
    let modules = || vec![config.canceller.clone(), config.delay.clone()];
    let good = proposal(4, 1);
    let mut data = good.clone();
    data.data[40] ^= 1;
    let mut longer = good.clone();
    longer.data.push(0);
    let mut flipped = good.clone();
    flipped.operation = SafeOperation::Call;
    for bad in [data, longer, flipped] {
        let refused = matching(owners(), modules(), NEW_GUARDIAN, bad);
        assert!(matches!(refused, Err(SignError::Refused { .. })));
    }
    // The chain's nonce is asked for separately, so a proposal for another one is refused.
    let mut later = good.clone();
    later.nonce = "5".into();
    assert!(matches!(
        replace_guardian_tx_matching(
            config.clone(),
            owners(),
            modules(),
            NEW_GUARDIAN.into(),
            "4".into(),
            later
        ),
        Err(SignError::Refused { .. })
    ));
    let mut unparsable = good;
    unparsable.to = "not an address".into();
    assert!(matches!(
        matching(owners(), modules(), NEW_GUARDIAN, unparsable),
        Err(SignError::Refused { .. })
    ));
}

#[test]
fn a_matching_replacement_for_other_owners_or_modules_is_refused() {
    let config = config();
    let modules = vec![config.canceller.clone(), config.delay.clone()];
    for (owners, modules, new_guardian) in [
        (vec![OWNER.into()], modules.clone(), NEW_GUARDIAN),
        (
            vec![GUARDIAN.into(), NEW_GUARDIAN.into()],
            modules.clone(),
            NEW_GUARDIAN,
        ),
        (
            vec![GUARDIAN.into(), OWNER.into()],
            vec![config.delay.clone()],
            NEW_GUARDIAN,
        ),
        (
            vec![GUARDIAN.into(), OWNER.into()],
            modules.clone(),
            GUARDIAN,
        ),
        (vec![GUARDIAN.into(), OWNER.into()], modules.clone(), OWNER),
        (
            vec![GUARDIAN.into(), OWNER.into()],
            modules.clone(),
            "not an address",
        ),
    ] {
        let refused = matching(owners, modules, new_guardian, proposal(0, 1));
        assert!(
            matches!(refused, Err(SignError::Refused { .. })),
            "{new_guardian}"
        );
    }
}

#[test]
fn the_pads_cross_the_boundary_as_owned_text_and_bytes() {
    let pads = pad_vaults(84_532).unwrap();
    assert_eq!(pads.len(), 12);
    assert!(
        pads.iter()
            .all(|p| p.chain_id == 84_532 && p.steps.len() == 2)
    );
    assert!(
        pads.iter()
            .all(|p| p.safe.starts_with("0x") && p.delay.len() == 42)
    );
    assert!(pad_vaults(1).unwrap().is_empty());
}

#[test]
fn the_vault_limits_come_from_the_core_and_fill_every_slot() {
    assert_eq!(max_owned_vaults(), 4);
    assert_eq!(max_guarded_vaults(), 8);
    assert_eq!(vault_slots(), 12);
    assert_eq!(pad_vaults(84_532).unwrap().len(), 12);
}

#[test]
fn the_pad_guardian_addresses_cross_as_checksummed_text_one_per_guarded_slot() {
    let addresses = pad_guardian_addresses(84_532).unwrap();
    assert_eq!(addresses.len(), 8);
    for address in &addresses {
        let parsed: alloy_primitives::Address = address.parse().unwrap();
        assert_eq!(&parsed.to_checksum(None), address);
    }
    assert!(pad_guardian_addresses(1).unwrap().is_empty());
}

#[test]
fn the_top_up_cap_is_ten_cancels_as_decimal_text_and_none_when_it_cannot_be_priced() {
    assert_eq!(
        guardian_topup_cap(84_532, "2000000000".into())
            .unwrap()
            .as_deref(),
        Some("3000000000000000")
    );
    assert!(
        guardian_topup_cap(1, "2000000000".into())
            .unwrap()
            .is_none()
    );
    assert!(guardian_topup_cap(84_532, "-1".into()).unwrap().is_none());
}

fn moved_of(config: &VaultConfig) -> VaultMove {
    VaultMove {
        chain_id: config.chain_id,
        safe: config.safe.clone(),
        delay: config.delay.clone(),
        canceller: config.canceller.clone(),
        owner: config.owner.clone(),
        guardian: config.guardian.clone(),
    }
}

#[test]
fn a_move_frame_names_its_vault_and_the_reads_that_check_it() {
    let config = config();
    let frame = Frame::VaultMove {
        moved: moved_of(&config),
        signature: vec![0; 65],
    };
    let named = frame_moved_vault(frame).unwrap();
    assert_eq!(named.vault, moved_of(&config));
    assert_eq!(named.read_calls, vault_read_calls(config).unwrap());
    assert_eq!(
        frame_moved_vault(Frame::PairCommit {
            commit: vec![0; 32]
        })
        .err(),
        Some(FrameError::Malformed)
    );
    let mut bad = moved_of(&vault_plan(params()).unwrap().config);
    bad.safe = "0x1000".into();
    assert_eq!(
        frame_moved_vault(Frame::VaultMove {
            moved: bad,
            signature: vec![0; 65],
        })
        .err(),
        Some(FrameError::Malformed)
    );
}

#[test]
fn a_moved_vault_gets_its_settings_only_from_reads_that_show_it() {
    let moved = moved_of(&config());
    assert!(matches!(
        moved_vault_config(moved.clone(), VaultSnapshot { results: vec![] }),
        Err(VaultError::Mismatch { .. })
    ));
    let mut bad = moved;
    bad.owner = "0x1000".into();
    assert_eq!(
        moved_vault_config(bad, VaultSnapshot { results: vec![] }).err(),
        Some(VaultError::BadAddress)
    );
}
