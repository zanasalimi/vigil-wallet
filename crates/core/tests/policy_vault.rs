//! The signing policy for vault requests: creating a vault, and Safe transactions.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

mod common;
mod policy_support;

use alloy_primitives::{Address, U256, address, keccak256};
use policy_support::{REQUEST_HASH, anchor, body_for, context, header, native_delta, verdict_with};
use vigil_core::policy::{
    ChainHead, ChipKind, PolicyOutcome, PrepareInputs, Prepared, ReasonCode, Requester,
    SignContext, SignError, SignRequest, Signer, VaultActionKind, VaultRef, VaultRole, Verdict,
    intent_for_choice, intent_options, prepare,
};
use vigil_core::vault::{
    AdminTicket, DelayItem, MAX_OWNED_VAULTS, MULTICALL3, MULTISEND_CALL_ONLY, MultiSendCall,
    Operation, SafeTx, VAULT_SLOTS, VaultConfig, VaultParams, batch_tx, delay_execute_call,
    delay_queue_call, guardian_gas_floor, guardian_topup_cap, replace_guardian_request, vault_plan,
};

const OWNER: Address = address!("f39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const GUARDIAN: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");
const NEW_GUARDIAN: Address = address!("3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");
const FRIEND: Address = address!("90F79bf6EB2c4f870365E785982E1f101E93b906");
const SIGNER: Signer = Signer::Derived { index: 0 };
const NOW: u64 = 1_796_688_000;

fn params() -> VaultParams {
    VaultParams {
        chain_id: 84_532,
        owner: OWNER,
        guardian: GUARDIAN,
        cooldown_secs: 86_400,
        salt: vec![1; 32],
    }
}

fn config() -> VaultConfig {
    vault_plan(&params()).unwrap().config
}

fn create(params: VaultParams) -> SignRequest {
    SignRequest::VaultCreate {
        signer: SIGNER,
        params,
        nonce: 4,
        max_fee_per_gas: U256::from(2_000_000_000_u64),
        max_priority_fee_per_gas: U256::from(1_000_000_u64),
    }
}

fn safe_tx(tx: SafeTx, ticket: Option<AdminTicket>) -> SignRequest {
    SignRequest::SafeTx {
        signer: SIGNER,
        tx,
        ticket,
    }
}

/// The phone holds this vault, which the policy requires before it accepts a core-built change.
fn held_vault() -> SignContext {
    held_as(VaultRole::Owner)
}

/// The same vault, held by the phone that guards it.
fn guarded_vault() -> SignContext {
    held_as(VaultRole::Guardian)
}

/// The context of the phone `from` signs on: the guardian's for the guardian address.
fn context_of(from: Address) -> SignContext {
    if from == GUARDIAN {
        guarded_vault()
    } else {
        held_vault()
    }
}

fn held_as(role: VaultRole) -> SignContext {
    let c = config();
    SignContext {
        vaults: vec![VaultRef {
            role,
            chain_id: 84_532,
            safe: c.safe,
            delay: c.delay,
            canceller: c.canceller,
            guardian: c.guardian,
            owner: c.owner,
        }],
        ..context()
    }
}

fn run(request: &SignRequest, from: Address) -> Result<Prepared, SignError> {
    prepare(&PrepareInputs {
        request,
        verdicts: &[],
        context: &context_of(from),
        from,
        anchor: &anchor(),
        now: NOW,
    })
}

fn plain(to: Address, value: u64, data: Vec<u8>, operation: Operation) -> SafeTx {
    SafeTx {
        chain_id: 84_532,
        safe: config().safe,
        to,
        value: U256::from(value),
        data,
        operation,
        nonce: U256::from(3),
    }
}

fn reasons(outcome: &PolicyOutcome) -> Vec<ReasonCode> {
    match outcome {
        PolicyOutcome::Allowed => Vec::new(),
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn sel(signature: &str) -> Vec<u8> {
    keccak256(signature)[..4].to_vec()
}

fn word(a: Address) -> Vec<u8> {
    a.into_word().to_vec()
}

#[test]
fn creating_a_vault_is_a_contract_call_caution_for_its_owner_and_says_what_it_does() {
    let request = create(params());
    let prepared = run(&request, OWNER).unwrap();
    // The batch deploys and wires contracts, so it takes the same hold as any contract call,
    // however clean the risk answers for its targets are.
    assert!(
        matches!(prepared.outcome, PolicyOutcome::Caution { .. }),
        "{:?}",
        prepared.outcome
    );
    assert_eq!(reasons(&prepared.outcome), vec![ReasonCode::ContractCall]);
    let plan = vault_plan(&params()).unwrap();
    let vault = prepared.summary.vault.as_ref().unwrap();
    assert_eq!(vault.kind, VaultActionKind::Create);
    assert_eq!(vault.safe, plan.config.safe);
    let tx = prepared.summary.transaction.as_ref().unwrap();
    assert_eq!(tx.to, Some(MULTICALL3));
    assert_eq!(tx.nonce, 4);
    assert_eq!(tx.gas_limit, plan.gas_limit);
    assert_eq!(tx.value.raw, plan.gas_reserve.to_string());
    assert_eq!(prepared.summary.chain_name, "Base Sepolia");
    // One line per thing the batch does, in plain words.
    let text: String = prepared
        .summary
        .lines
        .iter()
        .map(|l| l.text.clone())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(text.contains(&plan.config.safe.to_string()), "{text}");
    assert!(text.contains(&GUARDIAN.to_string()), "{text}");
    assert!(text.contains("24 hours"), "{text}");
    prepared.authorise(&prepared.confirm_digest).unwrap();
}

#[test]
fn the_confirmation_covers_every_input_of_the_vault() {
    let base = run(&create(params()), OWNER).unwrap().confirm_digest;
    let variants = [
        VaultParams {
            guardian: NEW_GUARDIAN,
            ..params()
        },
        VaultParams {
            cooldown_secs: 172_800,
            ..params()
        },
        VaultParams {
            salt: vec![2; 32],
            ..params()
        },
        VaultParams {
            chain_id: 8_453,
            ..params()
        },
    ];
    for variant in variants {
        assert_ne!(run(&create(variant), OWNER).unwrap().confirm_digest, base);
    }
    let later = SignRequest::VaultCreate {
        signer: SIGNER,
        params: params(),
        nonce: 5,
        max_fee_per_gas: U256::from(2_000_000_000_u64),
        max_priority_fee_per_gas: U256::from(1_000_000_u64),
    };
    assert_ne!(run(&later, OWNER).unwrap().confirm_digest, base);
}

#[test]
fn only_the_owner_can_sign_the_creation_and_only_for_a_valid_plan() {
    let request = create(params());
    assert!(matches!(
        run(&request, GUARDIAN),
        Err(SignError::Refused { .. })
    ));
    let bad = [
        VaultParams {
            chain_id: 1,
            ..params()
        },
        VaultParams {
            cooldown_secs: 5,
            ..params()
        },
        VaultParams {
            guardian: OWNER,
            ..params()
        },
        VaultParams {
            salt: vec![0; 5],
            ..params()
        },
    ];
    for params in bad {
        assert!(matches!(
            run(&create(params), OWNER),
            Err(SignError::Refused { .. })
        ));
    }
}

#[test]
fn an_absurd_fee_blocks_the_creation() {
    let mut ctx = context();
    ctx.head = Some(ChainHead {
        base_fee_per_gas: U256::from(1_000_000_u64),
        gas_limit: 30_000_000,
        timestamp: NOW,
    });
    let request = SignRequest::VaultCreate {
        signer: SIGNER,
        params: params(),
        nonce: 0,
        max_fee_per_gas: U256::from(10).pow(U256::from(12)),
        max_priority_fee_per_gas: U256::ONE,
    };
    let prepared = prepare(&PrepareInputs {
        request: &request,
        verdicts: &[],
        context: &ctx,
        from: OWNER,
        anchor: &anchor(),
        now: NOW,
    })
    .unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
    assert!(reasons(&prepared.outcome).contains(&ReasonCode::FeeAbsurd));
}

#[test]
fn a_transfer_out_of_the_vault_is_a_caution_that_skips_the_delay() {
    let request = safe_tx(plain(FRIEND, 1_000, Vec::new(), Operation::Call), None);
    let prepared = run(&request, OWNER).unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Caution { .. }));
    assert_eq!(reasons(&prepared.outcome), vec![ReasonCode::DelayBypass]);
    let vault = prepared.summary.vault.as_ref().unwrap();
    assert_eq!(vault.kind, VaultActionKind::Transfer);
    assert_eq!(vault.safe, config().safe);
    assert!(
        prepared
            .summary
            .lines
            .iter()
            .any(|l| l.text.contains(&FRIEND.to_string()))
    );
    prepared.authorise(&prepared.confirm_digest).unwrap();
}

#[test]
fn a_delegate_call_to_anything_but_multisend_is_refused() {
    for target in [
        FRIEND,
        config().delay,
        address!("40A2aCCbd92BCA938b02010E17A5b8929b49130D"),
    ] {
        let request = safe_tx(
            plain(target, 0, vec![1, 2, 3, 4], Operation::DelegateCall),
            None,
        );
        let prepared = run(&request, OWNER).unwrap();
        assert!(
            reasons(&prepared.outcome).contains(&ReasonCode::SafeDelegatecall),
            "{target}"
        );
        let error = prepared.authorise(&prepared.confirm_digest).unwrap_err();
        assert!(matches!(error, SignError::Refused { .. }), "{target}");
    }
}

#[test]
fn a_batch_is_read_call_by_call_and_may_not_delegate_inside() {
    let call = |to, data| MultiSendCall {
        to,
        value: U256::ZERO,
        data,
    };
    let transfer = call(FRIEND, Vec::new());
    let tx = batch_tx(
        84_532,
        config().safe,
        U256::ONE,
        &[MultiSendCall {
            value: U256::from(5),
            ..transfer
        }],
    );
    let prepared = run(&safe_tx(tx, None), OWNER).unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Caution { .. }));
    assert!(reasons(&prepared.outcome).contains(&ReasonCode::DelayBypass));

    // A packed batch whose single entry has operation 1 (delegate call).
    let mut packed = vec![1u8];
    packed.extend_from_slice(FRIEND.as_slice());
    packed.extend_from_slice(&[0u8; 32]);
    packed.extend_from_slice(&[0u8; 32]);
    let data = [
        sel("multiSend(bytes)"),
        U256::from(32).to_be_bytes::<32>().to_vec(),
        U256::from(packed.len()).to_be_bytes::<32>().to_vec(),
        packed.clone(),
        vec![0; 32 - packed.len() % 32],
    ]
    .concat();
    let evil = SafeTx {
        data,
        ..plain(MULTISEND_CALL_ONLY, 0, Vec::new(), Operation::DelegateCall)
    };
    let prepared = run(&safe_tx(evil, None), OWNER).unwrap();
    assert!(reasons(&prepared.outcome).contains(&ReasonCode::SafeDelegatecall));
    assert!(matches!(
        prepared.authorise(&prepared.confirm_digest),
        Err(SignError::Refused { .. })
    ));
}

fn admin_calls() -> Vec<(&'static str, SafeTx)> {
    let c = config();
    let to_safe = |data: Vec<u8>| SafeTx {
        to: c.safe,
        ..plain(c.safe, 0, data, Operation::Call)
    };
    vec![
        (
            "setGuard",
            to_safe([sel("setGuard(address)"), word(FRIEND)].concat()),
        ),
        (
            "enableModule",
            to_safe([sel("enableModule(address)"), word(FRIEND)].concat()),
        ),
        (
            "changeThreshold",
            to_safe(
                [
                    sel("changeThreshold(uint256)"),
                    U256::ONE.to_be_bytes::<32>().to_vec(),
                ]
                .concat(),
            ),
        ),
        (
            "swapOwner",
            to_safe(
                [
                    sel("swapOwner(address,address,address)"),
                    word(Address::ZERO),
                    word(GUARDIAN),
                    word(FRIEND),
                ]
                .concat(),
            ),
        ),
        // Any other call the Safe makes to itself changes the Safe.
        ("unknown self call", to_safe(vec![0xde, 0xad, 0xbe, 0xef])),
        ("self call with no data", to_safe(Vec::new())),
        (
            "delay cooldown",
            plain(
                c.delay,
                0,
                [
                    sel("setTxCooldown(uint256)"),
                    U256::ZERO.to_be_bytes::<32>().to_vec(),
                ]
                .concat(),
                Operation::Call,
            ),
        ),
        (
            "admin call inside a batch",
            batch_tx(
                84_532,
                c.safe,
                U256::ONE,
                &[MultiSendCall {
                    to: c.safe,
                    value: U256::ZERO,
                    data: [sel("setGuard(address)"), word(FRIEND)].concat(),
                }],
            ),
        ),
    ]
}

#[test]
fn admin_calls_are_blocked_without_a_ticket() {
    for (name, tx) in admin_calls() {
        let prepared = run(&safe_tx(tx, None), OWNER).unwrap();
        let found = reasons(&prepared.outcome);
        assert!(
            matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            "{name}"
        );
        assert!(
            found.contains(&ReasonCode::SafeAdminCall)
                || found.contains(&ReasonCode::DelayConfigChange),
            "{name}: {found:?}"
        );
        assert!(
            matches!(
                prepared.authorise(&prepared.confirm_digest),
                Err(SignError::Blocked { .. })
            ),
            "{name}"
        );
    }
}

fn replacement() -> (SafeTx, AdminTicket) {
    let c = config();
    let result = replace_guardian_request(
        &c,
        &[GUARDIAN, OWNER],
        &[c.canceller, c.delay],
        NEW_GUARDIAN,
        U256::from(3),
    )
    .unwrap();
    (result.tx, result.ticket)
}

#[test]
fn the_core_built_guardian_replacement_is_guarded_and_confirmed_like_any_other() {
    let (tx, ticket) = replacement();
    let prepared = run(&safe_tx(tx, Some(ticket)), OWNER).unwrap();
    let PolicyOutcome::Guarded { reasons } = &prepared.outcome else {
        panic!("expected guarded, got {:?}", prepared.outcome);
    };
    assert!(reasons.contains(&ReasonCode::SafeAdminCall));
    assert!(!reasons.iter().any(|r| r.is_refusal()));
    assert_eq!(
        prepared.summary.vault.as_ref().unwrap().kind,
        VaultActionKind::ReplaceGuardian
    );
    prepared.authorise(&prepared.confirm_digest).unwrap();
}

#[test]
fn a_ticketed_replacement_does_not_call_its_own_canceller_deploy_unknown() {
    // The factory that deploys the new canceller takes the salt with no selector, so the decoder
    // cannot name it. The ticket covers these exact bytes, built by this core, so the sheet does
    // not ask the owner to doubt a step of their own replacement.
    let unknown = |prepared: &Prepared| {
        prepared
            .summary
            .lines
            .iter()
            .any(|line| line.reason == Some(ReasonCode::UnknownCalldata))
    };
    let (tx, ticket) = replacement();
    let ticketed = run(&safe_tx(tx.clone(), Some(ticket)), OWNER).unwrap();
    assert!(!unknown(&ticketed));
    let PolicyOutcome::Guarded { reasons } = &ticketed.outcome else {
        panic!("expected guarded, got {:?}", ticketed.outcome);
    };
    assert!(!reasons.contains(&ReasonCode::UnknownCalldata));
    // Without the ticket nothing vouches for the bytes, and the step stays unknown.
    let bare = run(&safe_tx(tx, None), OWNER).unwrap();
    assert!(unknown(&bare));
}

#[test]
fn a_replacement_that_names_another_guardian_than_the_recorded_one_is_not_honoured() {
    let (tx, ticket) = replacement();
    let c = config();
    for recorded in [FRIEND, Address::ZERO] {
        let context = SignContext {
            vaults: vec![VaultRef {
                role: VaultRole::Owner,
                chain_id: 84_532,
                safe: c.safe,
                delay: c.delay,
                canceller: c.canceller,
                guardian: recorded,
                owner: c.owner,
            }],
            ..policy_support::context()
        };
        let request = safe_tx(tx.clone(), Some(ticket.clone()));
        let prepared = prepare(&PrepareInputs {
            request: &request,
            verdicts: &[],
            context: &context,
            from: OWNER,
            anchor: &anchor(),
            now: NOW,
        })
        .unwrap();
        assert!(
            matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            "{recorded}: {:?}",
            prepared.outcome
        );
        assert_ne!(
            prepared.summary.vault.as_ref().unwrap().kind,
            VaultActionKind::ReplaceGuardian
        );
    }
}

#[test]
fn a_ticket_does_not_cover_any_other_transaction() {
    let (tx, ticket) = replacement();
    // The same ticket on a changed transaction, and on an unrelated admin call.
    let changed = SafeTx {
        nonce: U256::from(4),
        ..tx.clone()
    };
    let swapped = SafeTx {
        data: [tx.data.clone(), vec![0]].concat(),
        ..tx
    };
    for tx in [changed, swapped] {
        let prepared = run(&safe_tx(tx, Some(ticket.clone())), OWNER).unwrap();
        assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
    }
    for (name, tx) in admin_calls() {
        let prepared = run(&safe_tx(tx, Some(ticket.clone())), OWNER).unwrap();
        assert!(
            matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            "{name}"
        );
    }
}

#[test]
fn a_ticket_never_unlocks_a_refusal() {
    // Even a ticketed transaction stays refused if it delegates outside MultiSendCallOnly.
    let (_, ticket) = replacement();
    let evil = plain(FRIEND, 0, vec![1, 2, 3, 4], Operation::DelegateCall);
    let prepared = run(&safe_tx(evil, Some(ticket)), OWNER).unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
    assert!(matches!(
        prepared.authorise(&prepared.confirm_digest),
        Err(SignError::Refused { .. })
    ));
}

#[test]
fn the_sheet_binds_the_safe_transaction_and_its_chain() {
    let tx = plain(FRIEND, 1_000, Vec::new(), Operation::Call);
    let base = run(&safe_tx(tx.clone(), None), OWNER).unwrap();
    for changed in [
        SafeTx {
            value: U256::from(1_001),
            ..tx.clone()
        },
        SafeTx {
            to: GUARDIAN,
            ..tx.clone()
        },
        SafeTx {
            nonce: U256::from(4),
            ..tx.clone()
        },
        SafeTx {
            safe: FRIEND,
            ..tx.clone()
        },
        SafeTx {
            chain_id: 8_453,
            ..tx.clone()
        },
    ] {
        let other = run(&safe_tx(changed, None), OWNER).unwrap();
        assert_ne!(other.confirm_digest, base.confirm_digest);
        assert_ne!(other.digest, base.digest);
    }
    // A unknown chain is refused like any other request.
    let unknown = SafeTx {
        chain_id: 1_234,
        ..tx
    };
    let prepared = run(&safe_tx(unknown, None), OWNER).unwrap();
    assert!(reasons(&prepared.outcome).contains(&ReasonCode::UnknownChain));
}

#[test]
fn the_new_reason_codes_carry_their_levels() {
    use vigil_core::reason::Level;
    for (code, wire, level) in [
        (
            ReasonCode::SafeRefundParams,
            "safe_refund_params",
            Level::Refused,
        ),
        (
            ReasonCode::VaultRequestExternal,
            "vault_request_external",
            Level::Refused,
        ),
        (ReasonCode::SafeNotPaired, "safe_not_paired", Level::Refused),
        (
            ReasonCode::ReplacementAttempts,
            "replacement_attempts",
            Level::Refused,
        ),
        (ReasonCode::VaultWrongChain, "vault_wrong_chain", Level::Red),
        (ReasonCode::DelayBypass, "delay_bypass", Level::Caution),
        (
            ReasonCode::VaultStateUnverified,
            "vault_state_unverified",
            Level::Caution,
        ),
    ] {
        assert_eq!(code.as_str(), wire);
        assert_eq!(code.level(), level);
        assert!(!code.raised_by_app());
    }
}

fn owner_tx(to: Address, data: &[u8]) -> SignRequest {
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: 84_532,
        tx: common::eip1559_tx(84_532, Some(to), 0u64, data, 200_000, 3_000_000_000u64),
    }
}

fn queue_call(to: Address) -> Vec<u8> {
    let c = config();
    delay_queue_call(
        &c,
        &DelayItem {
            to,
            value: U256::from(1),
            data: Vec::new(),
            operation: Operation::Call,
        },
    )
    .unwrap()
    .data
}

#[test]
fn queueing_a_withdrawal_is_shown_as_a_queue_action_and_not_blocked() {
    let c = config();
    let prepared = run(&owner_tx(c.delay, &queue_call(FRIEND)), OWNER).unwrap();
    assert_eq!(
        prepared.summary.vault.as_ref().unwrap().kind,
        VaultActionKind::Queue
    );
    assert!(!matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_site_cannot_ask_for_a_withdrawal_to_be_queued() {
    let c = config();
    let context = SignContext {
        requester: Requester::Dapp {
            domain: "example.org".to_owned(),
        },
        ..held_vault()
    };
    let request = owner_tx(c.delay, &queue_call(FRIEND));
    let prepared = prepare(&PrepareInputs {
        request: &request,
        verdicts: &[],
        context: &context,
        from: OWNER,
        anchor: &anchor(),
        now: NOW,
    })
    .unwrap();
    assert!(reasons(&prepared.outcome).contains(&ReasonCode::VaultRequestExternal));
    assert!(matches!(
        prepared.authorise(&prepared.confirm_digest),
        Err(SignError::Refused { .. })
    ));
}

#[test]
fn executing_the_head_item_is_not_blocked_but_any_other_delay_call_is() {
    let c = config();
    let item = DelayItem {
        to: FRIEND,
        value: U256::from(1),
        data: Vec::new(),
        operation: Operation::Call,
    };
    let execute = delay_execute_call(&c, &item).unwrap();
    let prepared = run(&owner_tx(c.delay, &execute.data), OWNER).unwrap();
    assert!(!matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
    let prepared = run(&owner_tx(c.delay, &[0xde, 0xad, 0xbe, 0xef]), OWNER).unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn the_guardian_being_replaced_can_approve_its_own_replacement() {
    // The old guardian co-signs the swap; it is the one phone that must agree to its removal.
    let (tx, ticket) = replacement();
    let prepared = run(&safe_tx(tx, Some(ticket)), GUARDIAN).unwrap();
    assert!(
        matches!(prepared.outcome, PolicyOutcome::Guarded { .. }),
        "{:?}",
        prepared.outcome
    );
    assert_eq!(
        prepared.summary.vault.as_ref().unwrap().kind,
        VaultActionKind::ReplaceGuardian
    );
    prepared.authorise(&prepared.confirm_digest).unwrap();
}

fn holding(count: usize) -> SignContext {
    let mut context = held_vault();
    let vault = context.vaults[0];
    context.vaults = vec![vault; count];
    context
}

fn run_with(request: &SignRequest, context: &SignContext) -> Result<Prepared, SignError> {
    prepare(&PrepareInputs {
        request,
        verdicts: &[],
        context,
        from: OWNER,
        anchor: &anchor(),
        now: NOW,
    })
}

#[test]
fn an_account_owns_at_most_four_vaults() {
    let request = create(params());
    assert!(run_with(&request, &holding(MAX_OWNED_VAULTS - 1)).is_ok());
    assert!(matches!(
        run_with(&request, &holding(MAX_OWNED_VAULTS)),
        Err(SignError::Refused { .. })
    ));
}

#[test]
fn vaults_guarded_for_other_owners_do_not_count_towards_the_owned_limit() {
    let request = create(params());
    let mut context = holding(MAX_OWNED_VAULTS - 1);
    let mut guarded = context.vaults[0];
    // A guarded vault never counts as owned, whatever owner its pin records.
    guarded.role = VaultRole::Guardian;
    context
        .vaults
        .extend(std::iter::repeat_n(guarded, VAULT_SLOTS - MAX_OWNED_VAULTS));
    assert!(run_with(&request, &context).is_ok());
}

#[test]
fn a_context_with_more_than_twelve_vaults_is_refused_for_any_request() {
    let request = safe_tx(plain(FRIEND, 0, Vec::new(), Operation::Call), None);
    assert!(matches!(
        run_with(&request, &holding(VAULT_SLOTS + 1)),
        Err(SignError::Refused { .. })
    ));
}

fn cancel_data(nonce: u64) -> Vec<u8> {
    let mut data = sel("cancel(uint256)");
    data.extend(U256::from(nonce).to_be_bytes::<32>());
    data
}

fn guardian_tx(to: Address, value: u64, data: &[u8]) -> SignRequest {
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: 84_532,
        tx: common::eip1559_tx(84_532, Some(to), value, data, 90_000, 3_000_000_000u64),
    }
}

/// A signed simulation of `request` sent by `from` that moved and granted nothing.
fn quiet_simulation(request: &SignRequest, from: Address) -> Verdict {
    let mut body = body_for(request, serde_json::json!([]));
    body["from"] = serde_json::json!(from.to_checksum(None));
    verdict_with(&body, &header(84_532), REQUEST_HASH)
}

fn prepared_by(request: &SignRequest, from: Address, verdicts: &[Verdict]) -> Prepared {
    prepare(&PrepareInputs {
        request,
        verdicts,
        context: &context_of(from),
        from,
        anchor: &anchor(),
        now: NOW,
    })
    .unwrap()
}

#[test]
fn the_guardian_stopping_a_withdrawal_is_allowed_with_a_tap() {
    let c = config();
    let request = guardian_tx(c.canceller, 0, &cancel_data(1));
    let prepared = prepared_by(&request, GUARDIAN, &[quiet_simulation(&request, GUARDIAN)]);
    assert_eq!(prepared.outcome, PolicyOutcome::Allowed);
    assert!(
        prepared
            .summary
            .lines
            .iter()
            .any(|l| l.text.starts_with("Stops"))
    );
}

#[test]
fn a_stop_is_allowed_only_when_it_is_exactly_the_guardians_cancel() {
    let c = config();
    let mut padded = cancel_data(1);
    padded.push(0);
    let cases = [
        // Another account of this phone is not the recorded guardian.
        (guardian_tx(c.canceller, 0, &cancel_data(1)), OWNER),
        (guardian_tx(c.canceller, 1, &cancel_data(1)), GUARDIAN),
        (guardian_tx(c.canceller, 0, &padded), GUARDIAN),
        (
            guardian_tx(c.canceller, 0, &sel("cancel(uint128)")),
            GUARDIAN,
        ),
        (guardian_tx(FRIEND, 0, &cancel_data(1)), GUARDIAN),
    ];
    for (request, from) in cases {
        let prepared = prepared_by(&request, from, &[quiet_simulation(&request, from)]);
        assert_ne!(prepared.outcome, PolicyOutcome::Allowed, "{from}");
    }
}

#[test]
fn a_stop_that_moves_anything_or_is_not_simulated_is_not_allowed() {
    let c = config();
    let request = guardian_tx(c.canceller, 0, &cancel_data(1));
    let unsimulated = prepared_by(&request, GUARDIAN, &[]);
    assert_ne!(unsimulated.outcome, PolicyOutcome::Allowed);
    let mut body = body_for(&request, serde_json::json!([native_delta("-1")]));
    body["from"] = serde_json::json!(GUARDIAN.to_checksum(None));
    let moving = verdict_with(&body, &header(84_532), REQUEST_HASH);
    let prepared = prepared_by(&request, GUARDIAN, &[moving]);
    assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_stop_is_not_held_up_by_what_the_risk_engine_says_about_the_canceller() {
    // The canceller is never on Sourcify: the core pins its code when the vault is paired.
    let c = config();
    let request = guardian_tx(c.canceller, 0, &cancel_data(1));
    let unverified = serde_json::json!({
        "verdict": "risk",
        "chain_id": "84532",
        "address": c.canceller.to_checksum(None),
        "role": "target",
        "level": "yellow",
        "kind": "contract",
        "reasons": ["unverified_contract"],
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    });
    let mut simulation = body_for(&request, serde_json::json!([]));
    simulation["from"] = serde_json::json!(GUARDIAN.to_checksum(None));
    simulation["risk_reasons"] = serde_json::json!(["unverified_contract", "spender_young"]);
    let verdicts = [
        verdict_with(&simulation, &header(84_532), REQUEST_HASH),
        verdict_with(&unverified, &header(84_532), REQUEST_HASH),
    ];
    let prepared = prepared_by(&request, GUARDIAN, &verdicts);
    assert_eq!(prepared.outcome, PolicyOutcome::Allowed);
}

/// `execTransaction` calldata for a Safe transaction whose signatures the policy does not read.
fn exec_data(to: Address, op: u8, inner: &[u8], gas_price: u64, refund: Address) -> Vec<u8> {
    let mut out = sel(
        "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
    );
    let padded = inner.len().div_ceil(32) * 32;
    let num = |n: u64| U256::from(n).to_be_bytes::<32>().to_vec();
    out.extend(word(to));
    out.extend(num(1));
    out.extend(num(320));
    out.extend(num(u64::from(op)));
    out.extend(num(0));
    out.extend(num(0));
    out.extend(num(gas_price));
    out.extend(word(Address::ZERO));
    out.extend(word(refund));
    out.extend(num(320 + 32 + padded as u64));
    out.extend(num(inner.len() as u64));
    out.extend(inner);
    out.extend(vec![0u8; padded - inner.len()]);
    out.extend(num(0));
    out
}

#[test]
fn sending_a_release_both_phones_signed_is_a_transfer_out_of_the_vault() {
    let c = config();
    let prepared = run(
        &owner_tx(c.safe, &exec_data(FRIEND, 0, &[], 0, Address::ZERO)),
        OWNER,
    )
    .unwrap();
    assert!(
        !matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
        "{:?}",
        prepared.outcome
    );
    assert_eq!(
        prepared.summary.vault.as_ref().unwrap().kind,
        VaultActionKind::Transfer
    );
}

#[test]
fn a_signed_safe_transaction_that_changes_the_vault_or_pays_out_gas_stays_blocked() {
    let c = config();
    let cases = [
        exec_data(c.safe, 0, &[0xde, 0xad], 0, Address::ZERO),
        exec_data(c.delay, 0, &[0xde, 0xad], 0, Address::ZERO),
        exec_data(FRIEND, 1, &[], 0, Address::ZERO),
        exec_data(FRIEND, 0, &[], 1, Address::ZERO),
        exec_data(FRIEND, 0, &[], 0, FRIEND),
    ];
    for data in cases {
        let prepared = run(&owner_tx(c.safe, &data), OWNER).unwrap();
        assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
    }
}

/// The `execTransaction` the owner phone sends once both phones signed the replacement: the
/// batch, a delegate call to the call-only multi-send, nothing paid out as a gas refund.
fn replacement_exec(
    inner: &SafeTx,
    to: Address,
    op: u8,
    gas_price: u64,
    refund: Address,
) -> Vec<u8> {
    with_signatures(exec_data(to, op, &inner.data, gas_price, refund), &[27, 28])
}

/// `exec` with its signatures field replaced by one 65-byte entry per `v` given and its value
/// word cleared, since a replacement sends nothing.
fn with_signatures(mut exec: Vec<u8>, vs: &[u8]) -> Vec<u8> {
    exec[36..68].fill(0);
    // The helper ends with an empty signatures field: drop its length word and add ours.
    exec.truncate(exec.len() - 32);
    let packed: Vec<u8> = vs
        .iter()
        .flat_map(|v| {
            let mut entry = vec![7u8; 64];
            entry.push(*v);
            entry
        })
        .collect();
    exec.extend(U256::from(packed.len()).to_be_bytes::<32>());
    exec.extend(&packed);
    exec.extend(vec![0u8; packed.len().div_ceil(32) * 32 - packed.len()]);
    exec
}

fn replacement_exec_ok() -> Vec<u8> {
    let (tx, _) = replacement();
    replacement_exec(&tx, tx.to, 1, 0, Address::ZERO)
}

#[test]
fn sending_a_replacement_both_phones_signed_is_not_a_blocked_admin_call() {
    let c = config();
    let prepared = run(&owner_tx(c.safe, &replacement_exec_ok()), OWNER).unwrap();
    let found = reasons(&prepared.outcome);
    assert!(
        !matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
        "{found:?}"
    );
    assert!(!found.contains(&ReasonCode::SafeAdminCall), "{found:?}");
    assert_eq!(
        prepared.summary.vault.as_ref().unwrap().kind,
        VaultActionKind::ReplaceGuardian
    );
    prepared.authorise(&prepared.confirm_digest).unwrap();
}

#[test]
fn a_replacement_in_either_list_order_the_safe_reports_is_recognised() {
    let c = config();
    for (owners, modules) in [
        ([OWNER, GUARDIAN], [c.delay, c.canceller]),
        ([OWNER, GUARDIAN], [c.canceller, c.delay]),
        ([GUARDIAN, OWNER], [c.delay, c.canceller]),
    ] {
        let tx = replace_guardian_request(&c, &owners, &modules, NEW_GUARDIAN, U256::from(3))
            .unwrap()
            .tx;
        let data = replacement_exec(&tx, tx.to, 1, 0, Address::ZERO);
        let prepared = run(&owner_tx(c.safe, &data), OWNER).unwrap();
        assert!(!matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
    }
}

#[test]
fn a_replacement_that_is_not_byte_identical_to_the_rebuilt_one_stays_blocked() {
    let c = config();
    let (tx, _) = replacement();
    let blocked = |data: &[u8]| {
        let prepared = run(&owner_tx(c.safe, data), OWNER).unwrap();
        assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
        assert!(reasons(&prepared.outcome).contains(&ReasonCode::SafeAdminCall));
        assert_ne!(
            prepared.summary.vault.as_ref().map(|v| v.kind),
            Some(VaultActionKind::ReplaceGuardian)
        );
    };
    // Every byte of the batch is covered, including the deployed code and the salt.
    for at in (0..tx.data.len()).step_by(7) {
        let mut changed = tx.clone();
        changed.data[at] ^= 1;
        blocked(&replacement_exec(&changed, tx.to, 1, 0, Address::ZERO));
    }
    let mut longer = tx.clone();
    longer.data.push(0);
    blocked(&replacement_exec(&longer, tx.to, 1, 0, Address::ZERO));
    // Another target, the right target as a plain call, and a gas refund.
    blocked(&replacement_exec(&tx, FRIEND, 1, 0, Address::ZERO));
    // A plain call to the multi-send is an ordinary transfer-style exec, never a replacement.
    let plain_call = run(
        &owner_tx(c.safe, &replacement_exec(&tx, tx.to, 0, 0, Address::ZERO)),
        OWNER,
    )
    .unwrap();
    assert_ne!(
        plain_call.summary.vault.map(|v| v.kind),
        Some(VaultActionKind::ReplaceGuardian)
    );
    blocked(&replacement_exec(&tx, tx.to, 1, 1, Address::ZERO));
    blocked(&replacement_exec(&tx, tx.to, 1, 0, FRIEND));
    // A replacement for a guardian that is not the one recorded for the vault.
    let other = replace_guardian_request(
        &VaultConfig {
            guardian: FRIEND,
            ..c.clone()
        },
        &[OWNER, FRIEND],
        &[c.delay, c.canceller],
        NEW_GUARDIAN,
        U256::from(3),
    )
    .unwrap()
    .tx;
    blocked(&replacement_exec(&other, other.to, 1, 0, Address::ZERO));
}

#[test]
fn a_replacement_asked_for_by_a_site_stays_blocked_as_an_external_request() {
    let c = config();
    {
        let context = SignContext {
            requester: Requester::Dapp {
                domain: "example.com".into(),
            },
            ..held_vault()
        };
        let request = owner_tx(c.safe, &replacement_exec_ok());
        let prepared = prepare(&PrepareInputs {
            request: &request,
            verdicts: &[],
            context: &context,
            from: OWNER,
            anchor: &anchor(),
            now: NOW,
        })
        .unwrap();
        assert!(reasons(&prepared.outcome).contains(&ReasonCode::VaultRequestExternal));
        assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
    }
}

#[test]
fn a_replacement_must_carry_exactly_two_own_ecdsa_signatures() {
    let c = config();
    let (tx, _) = replacement();
    let base = || exec_data(tx.to, 1, &tx.data, 0, Address::ZERO);
    // v = 1 is an approved hash: the owner's consent would be a call it made earlier, and v = 0
    // hands the check to a contract.
    for vs in [
        vec![27, 1],
        vec![1, 28],
        vec![0, 28],
        vec![27, 0],
        vec![27],
        vec![27, 28, 27],
        vec![27, 31],
        vec![],
    ] {
        let prepared = run(&owner_tx(c.safe, &with_signatures(base(), &vs)), OWNER).unwrap();
        assert!(
            matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            "{vs:?}"
        );
        assert!(reasons(&prepared.outcome).contains(&ReasonCode::SafeAdminCall));
    }
    // A field that is not two 65-byte entries.
    let mut short = with_signatures(base(), &[27, 28]);
    let at = short.len() - 160 - 32;
    short[at + 31] = 129;
    let prepared = run(&owner_tx(c.safe, &short), OWNER).unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_replacement_with_gas_fields_the_core_never_sets_stays_blocked() {
    let c = config();
    for word in [4usize, 5] {
        let mut data = replacement_exec_ok();
        data[4 + 32 * word + 31] = 1;
        let prepared = run(&owner_tx(c.safe, &data), OWNER).unwrap();
        assert!(
            matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            "{word}"
        );
    }
}

#[test]
fn the_summary_names_the_new_guardian_and_canceller_the_replacement_installs() {
    let c = config();
    let build = |guardian| {
        replace_guardian_request(
            &c,
            &[c.owner, c.guardian],
            &[c.delay, c.canceller],
            guardian,
            U256::from(3),
        )
        .unwrap()
    };
    let built = build(NEW_GUARDIAN);
    let data = replacement_exec(&built.tx, built.tx.to, 1, 0, Address::ZERO);
    let prepared = run(&owner_tx(c.safe, &data), OWNER).unwrap();
    let text: Vec<&str> = prepared
        .summary
        .lines
        .iter()
        .map(|l| l.text.as_str())
        .collect();
    for shown in [NEW_GUARDIAN.to_string(), built.config.canceller.to_string()] {
        assert!(text.iter().any(|t| t.contains(&shown)), "{shown}: {text:?}");
    }
    // What is shown is bound into the confirmation.
    let other = build(FRIEND);
    let other_data = replacement_exec(&other.tx, other.tx.to, 1, 0, Address::ZERO);
    let other_prepared = run(&owner_tx(c.safe, &other_data), OWNER).unwrap();
    assert_ne!(prepared.confirm_digest, other_prepared.confirm_digest);
}

#[test]
fn only_an_owner_pin_makes_a_call_to_the_vault_one_of_its_own_actions() {
    let c = config();
    let request = owner_tx(c.delay, &queue_call(FRIEND));
    let owned = run_with(&request, &held_vault()).unwrap();
    assert_eq!(
        owned.summary.vault.as_ref().unwrap().kind,
        VaultActionKind::Queue
    );
    // The guardian phone's wallet account gets no "your vault" treatment for a vault it guards.
    let guarded = run_with(&request, &guarded_vault()).unwrap();
    assert!(
        guarded.summary.vault.is_none(),
        "{:?}",
        guarded.summary.vault
    );
}

#[test]
fn a_stop_counts_only_on_the_phone_that_guards_the_vault() {
    let c = config();
    let request = guardian_tx(c.canceller, 0, &cancel_data(1));
    let verdicts = [quiet_simulation(&request, GUARDIAN)];
    let on_owner = prepare(&PrepareInputs {
        request: &request,
        verdicts: &verdicts,
        context: &held_vault(),
        from: GUARDIAN,
        anchor: &anchor(),
        now: NOW,
    })
    .unwrap();
    assert_ne!(on_owner.outcome, PolicyOutcome::Allowed);
    assert!(
        !on_owner
            .summary
            .lines
            .iter()
            .any(|l| l.text.starts_with("Stops"))
    );
}

/// The top-up cap at the fee `guardian_tx` pays.
fn cap() -> U256 {
    guardian_topup_cap(84_532, U256::from(3_000_000_000u64)).unwrap()
}

fn top_up(value: U256, context: &SignContext) -> Prepared {
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: 84_532,
        tx: common::eip1559_tx(84_532, Some(GUARDIAN), value, &[], 21_000, 3_000_000_000u64),
    };
    let verdicts = [quiet_simulation(&request, FRIEND)];
    prepare(&PrepareInputs {
        request: &request,
        verdicts: &verdicts,
        context,
        from: FRIEND,
        anchor: &anchor(),
        now: NOW,
    })
    .unwrap()
}

const GUARDIAN_LINE: &str = "Your guardian account for this vault";

#[test]
fn the_top_up_cap_is_ten_cancels_at_the_fee_and_above_the_gas_floor() {
    let fee = U256::from(3_000_000_000u64);
    let floor = guardian_gas_floor(84_532, fee).unwrap();
    assert_eq!(cap(), floor / U256::from(3) * U256::from(10));
    assert!(cap() > floor);
    assert_eq!(guardian_topup_cap(1, fee), None);
}

#[test]
fn a_top_up_of_the_guardian_account_is_named_up_to_the_cap_and_a_caution_above_it() {
    for value in [U256::from(1), cap()] {
        let prepared = top_up(value, &guarded_vault());
        assert!(
            prepared
                .summary
                .lines
                .iter()
                .any(|l| l.text == GUARDIAN_LINE),
            "{value}"
        );
        assert!(!reasons(&prepared.outcome).contains(&ReasonCode::GuardianTopupOverCap));
    }
    let over = top_up(cap() + U256::from(1), &guarded_vault());
    assert!(reasons(&over.outcome).contains(&ReasonCode::GuardianTopupOverCap));
    assert!(!over.summary.lines.iter().any(|l| l.text == GUARDIAN_LINE));
    assert!(!matches!(over.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn the_guardian_account_of_an_owned_vault_is_not_named_or_capped() {
    for value in [U256::from(1), cap() + U256::from(1)] {
        let prepared = top_up(value, &held_vault());
        assert!(
            !prepared
                .summary
                .lines
                .iter()
                .any(|l| l.text == GUARDIAN_LINE)
        );
        assert!(!reasons(&prepared.outcome).contains(&ReasonCode::GuardianTopupOverCap));
    }
}

#[test]
fn the_top_up_caution_is_a_core_caution() {
    let code = ReasonCode::GuardianTopupOverCap;
    assert_eq!(code.as_str(), "guardian_topup_over_cap");
    assert_eq!(code.level(), vigil_core::reason::Level::Caution);
    assert!(!code.raised_by_app());
}

fn queue_request(item_to: Address, value: u64, data: Vec<u8>) -> SignRequest {
    let c = config();
    let call = delay_queue_call(
        &c,
        &DelayItem {
            to: item_to,
            value: U256::from(value),
            data,
            operation: Operation::Call,
        },
    )
    .unwrap();
    owner_tx(c.delay, &call.data)
}

fn chips_for(request: &SignRequest, from: Address, vaults: &[VaultRef]) -> Vec<(ChipKind, String)> {
    intent_options(request, from, NOW, vaults)
        .unwrap()
        .unwrap()
        .chips
        .into_iter()
        .map(|chip| (chip.kind, chip.label))
        .collect()
}

fn derived_label(request: &SignRequest, from: Address, vaults: &[VaultRef]) -> String {
    chips_for(request, from, vaults)
        .into_iter()
        .find(|(kind, _)| *kind == ChipKind::Derived)
        .unwrap()
        .1
}

#[test]
fn queueing_a_withdrawal_from_an_owned_vault_is_named_as_one() {
    let vaults = held_vault().vaults;
    let to_friend = derived_label(
        &queue_request(FRIEND, 2_500_000_000_000_000, vec![]),
        OWNER,
        &vaults,
    );
    assert!(
        to_friend.starts_with("Withdraw 0.0025 ETH from your vault to 0x90F7"),
        "{to_friend}"
    );
    let to_self = derived_label(
        &queue_request(OWNER, 2_500_000_000_000_000, vec![]),
        OWNER,
        &vaults,
    );
    assert_eq!(to_self, "Withdraw 0.0025 ETH from your vault");
}

#[test]
fn a_queued_call_that_is_not_a_withdrawal_is_named_for_what_it_calls() {
    let vaults = held_vault().vaults;
    let label = derived_label(
        &queue_request(FRIEND, 0, vec![0xde, 0xad, 0xbe, 0xef]),
        OWNER,
        &vaults,
    );
    assert!(label.starts_with("Queue a call to 0x90F7"), "{label}");
    assert!(label.ends_with("from your vault"), "{label}");
}

#[test]
fn a_vault_withdrawal_keeps_its_decoys_and_not_sure() {
    let vaults = held_vault().vaults;
    let chips = chips_for(&queue_request(FRIEND, 1, vec![]), OWNER, &vaults);
    let count = |wanted| chips.iter().filter(|(kind, _)| *kind == wanted).count();
    assert_eq!(
        (
            count(ChipKind::Derived),
            count(ChipKind::Decoy),
            count(ChipKind::NotSure)
        ),
        (1, 2, 1)
    );
    let request = queue_request(FRIEND, 1, vec![]);
    assert!(intent_for_choice(&request, OWNER, NOW, &vaults, "decoy_validate").is_ok());
}

#[test]
fn the_vault_wording_needs_the_core_to_hold_the_vault_for_this_account() {
    let request = queue_request(FRIEND, 1, vec![]);
    let plain = |vaults: &[VaultRef]| derived_label(&request, OWNER, vaults);
    assert!(plain(&[]).starts_with("Something else: call "));
    // The phone that guards the vault is not its owner.
    assert!(plain(&guarded_vault().vaults).starts_with("Something else: call "));
    let mut other_chain = held_vault().vaults;
    other_chain[0].chain_id = 8_453;
    assert!(plain(&other_chain).starts_with("Something else: call "));
    // The Safe itself is not the Delay: a direct call there is no withdrawal.
    let direct = owner_tx(config().safe, &queue_call(FRIEND));
    assert!(
        derived_label(&direct, OWNER, &held_vault().vaults).starts_with("Something else: call ")
    );
}

#[test]
fn a_queued_item_aimed_back_at_the_vault_is_no_withdrawal() {
    let c = config();
    let vaults = held_vault().vaults;
    // The wallet's own builder refuses these, so the call is made by hand.
    let mut data = sel("execTransactionFromModule(address,uint256,bytes,uint8)");
    data.extend(word(c.safe));
    data.extend([0u8; 32]);
    data.extend(U256::from(128).to_be_bytes::<32>());
    data.extend([0u8; 32]);
    data.extend([0u8; 32]);
    let label = derived_label(&owner_tx(c.delay, &data), OWNER, &vaults);
    assert!(label.starts_with("Something else: call "), "{label}");
}

#[test]
fn the_guardian_stop_and_the_delay_housekeeping_calls_are_named() {
    let c = config();
    let stop = guardian_tx(c.canceller, 0, &cancel_data(4));
    assert_eq!(
        derived_label(&stop, GUARDIAN, &guarded_vault().vaults),
        "Stop the waiting withdrawals from the vault, up to number 4"
    );
    // Only the recorded guardian's own account stops anything.
    assert!(derived_label(&stop, OWNER, &guarded_vault().vaults).starts_with("Something else"));
    let skip = owner_tx(c.delay, &sel("skipExpired()"));
    assert_eq!(
        derived_label(&skip, OWNER, &held_vault().vaults),
        "Clear the expired withdrawals from your vault"
    );
}

fn simulation_with_risk(request: &SignRequest, reasons: &[&str]) -> Verdict {
    let mut body = body_for(request, serde_json::json!([]));
    body["from"] = serde_json::json!(OWNER.to_checksum(None));
    body["risk_reasons"] = serde_json::json!(reasons);
    verdict_with(&body, &header(84_532), REQUEST_HASH)
}

fn prepared_with(request: &SignRequest, context: &SignContext, verdicts: &[Verdict]) -> Prepared {
    prepare(&PrepareInputs {
        request,
        verdicts,
        context,
        from: OWNER,
        anchor: &anchor(),
        now: NOW,
    })
    .unwrap()
}

const CONTRACT_CAUTIONS: [ReasonCode; 5] = [
    ReasonCode::UnverifiedContract,
    ReasonCode::EnvOpcodeOnValuePath,
    ReasonCode::HackFlagCaution,
    ReasonCode::ContractCall,
    ReasonCode::RiskIncomplete,
];

#[test]
fn an_owned_vaults_delay_does_not_raise_contract_cautions() {
    let request = queue_request(FRIEND, 1, vec![]);
    let noisy = simulation_with_risk(
        &request,
        &[
            "unverified_contract",
            "env_opcode_on_value_path",
            "hack_flag_caution",
            "risk_incomplete",
        ],
    );
    let prepared = prepared_with(&request, &held_vault(), &[noisy]);
    let shown = reasons(&prepared.outcome);
    for code in CONTRACT_CAUTIONS {
        assert!(!shown.contains(&code), "{code}: {shown:?}");
    }
    assert_eq!(
        prepared.summary.vault.as_ref().unwrap().kind,
        VaultActionKind::Queue
    );
}

#[test]
fn the_same_cautions_stay_where_the_core_cannot_prove_the_vault_is_the_users() {
    let request = queue_request(FRIEND, 1, vec![]);
    let noisy = simulation_with_risk(
        &request,
        &[
            "unverified_contract",
            "env_opcode_on_value_path",
            "hack_flag_caution",
            "risk_incomplete",
        ],
    );
    for context in [context(), guarded_vault()] {
        let shown =
            reasons(&prepared_with(&request, &context, std::slice::from_ref(&noisy)).outcome);
        for code in CONTRACT_CAUTIONS {
            assert!(shown.contains(&code), "{code}: {shown:?}");
        }
    }
    // A site asking for it is not the wallet's own queueing.
    let site = SignContext {
        requester: Requester::Dapp {
            domain: "example.org".to_owned(),
        },
        ..held_vault()
    };
    let shown = reasons(&prepared_with(&request, &site, std::slice::from_ref(&noisy)).outcome);
    assert!(shown.contains(&ReasonCode::ContractCall), "{shown:?}");
}

#[test]
fn an_owned_queue_that_moves_nothing_now_is_allowed() {
    // Queueing only records the item; the money moves after the wait, when the guardian could
    // have stopped it. With nothing left to flag the sheet must not invent a reason.
    let request = queue_request(FRIEND, 1, vec![]);
    let quiet = simulation_with_risk(&request, &["unverified_contract", "risk_incomplete"]);
    let prepared = prepared_with(&request, &held_vault(), &[quiet]);
    assert_eq!(prepared.outcome, PolicyOutcome::Allowed);
}

#[test]
fn an_owned_queue_that_moves_anything_now_is_blocked() {
    let request = queue_request(FRIEND, 1, vec![]);
    let mut body = body_for(&request, serde_json::json!([native_delta("-1")]));
    body["from"] = serde_json::json!(OWNER.to_checksum(None));
    let moving = verdict_with(&body, &header(84_532), REQUEST_HASH);
    let prepared = prepared_with(&request, &held_vault(), &[moving]);
    assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn an_owned_queue_still_shows_red_findings_and_the_risk_of_what_it_pays() {
    let request = queue_request(FRIEND, 1, vec![]);
    let flagged = simulation_with_risk(&request, &["hack_flag_red", "unverified_contract"]);
    let shown = reasons(&prepared_with(&request, &held_vault(), &[flagged]).outcome);
    assert!(shown.contains(&ReasonCode::HackFlagRed), "{shown:?}");
    assert!(
        !shown.contains(&ReasonCode::UnverifiedContract),
        "{shown:?}"
    );
}

#[test]
fn the_summary_names_the_network_not_its_number() {
    let request = queue_request(FRIEND, 1, vec![]);
    let prepared = prepared_with(&request, &held_vault(), &[]);
    let lines: Vec<&str> = prepared
        .summary
        .lines
        .iter()
        .map(|l| l.text.as_str())
        .collect();
    assert!(lines.contains(&"Network: Base Sepolia"), "{lines:?}");
    assert!(
        !lines.iter().any(|l| l.contains("chain 84532")),
        "{lines:?}"
    );
}

#[test]
fn a_stop_that_was_not_simulated_says_so_without_calling_the_request_unknown() {
    let c = config();
    let request = guardian_tx(c.canceller, 0, &cancel_data(1));
    let prepared = prepared_by(&request, GUARDIAN, &[]);
    // As hard to sign as any unchecked request: only the wording is particular to a stop.
    assert_eq!(
        reasons(&prepared.outcome),
        vec![ReasonCode::VerdictUnavailable]
    );
    let unavailable: Vec<&str> = prepared
        .summary
        .lines
        .iter()
        .filter(|l| l.reason == Some(ReasonCode::VerdictUnavailable))
        .map(|l| l.text.as_str())
        .collect();
    assert_eq!(
        unavailable,
        ["This stop was not simulated: if it fails, you still pay the network fee"]
    );
}

#[test]
fn an_unsimulated_call_that_is_not_a_stop_keeps_the_general_line() {
    let c = config();
    let request = guardian_tx(c.canceller, 1, &cancel_data(1));
    let prepared = prepared_by(&request, GUARDIAN, &[]);
    assert!(
        prepared
            .summary
            .lines
            .iter()
            .any(|l| l.text == "Vigil could not check this request")
    );
}

fn to_name(request: &SignRequest, from: Address) -> Option<String> {
    prepared_by(request, from, &[])
        .summary
        .transaction
        .unwrap()
        .to_name
}

#[test]
fn the_contracts_of_a_paired_vault_are_named_for_the_end_that_uses_them() {
    let c = config();
    assert_eq!(
        to_name(&owner_tx(c.delay, &queue_call(FRIEND)), OWNER).as_deref(),
        Some("Your vault's delay module")
    );
    assert_eq!(
        to_name(&owner_tx(c.safe, &sel("nonce()")), OWNER).as_deref(),
        Some("Your vault's Safe")
    );
    assert_eq!(
        to_name(&guardian_tx(c.canceller, 0, &cancel_data(1)), GUARDIAN).as_deref(),
        Some("Stop contract of a vault you guard")
    );
}

#[test]
fn no_other_contract_is_named_as_part_of_a_vault() {
    let c = config();
    assert_eq!(to_name(&owner_tx(FRIEND, &sel("nonce()")), OWNER), None);
    // To the guardian the vault's own contracts are someone else's.
    assert_eq!(
        to_name(&guardian_tx(c.delay, 0, &sel("nonce()")), GUARDIAN),
        None
    );
    assert_eq!(
        to_name(&guardian_tx(c.safe, 0, &sel("nonce()")), GUARDIAN),
        None
    );
    assert_eq!(
        to_name(&owner_tx(c.canceller, &sel("nonce()")), OWNER),
        None
    );
    let elsewhere = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: 8453,
        tx: common::eip1559_tx(
            8453,
            Some(c.delay),
            0u64,
            &queue_call(FRIEND),
            200_000,
            1u64,
        ),
    };
    assert_eq!(to_name(&elsewhere, OWNER), None);
}

#[test]
fn a_vault_contract_is_named_only_for_the_account_that_uses_it() {
    let c = config();
    assert_eq!(to_name(&owner_tx(c.safe, &sel("nonce()")), FRIEND), None);
    assert_eq!(
        to_name(&owner_tx(c.delay, &queue_call(FRIEND)), FRIEND),
        None
    );
    // Only the exact stop the guardian signs names the stop contract.
    assert_eq!(
        to_name(&guardian_tx(c.canceller, 0, &sel("nonce()")), GUARDIAN),
        None
    );
    assert_eq!(
        to_name(&guardian_tx(c.canceller, 0, &cancel_data(1)), FRIEND),
        None
    );
}

#[test]
fn sending_a_replacement_both_phones_signed_is_named_as_a_guardian_replacement() {
    let data = replacement_exec_ok();
    assert_eq!(replacement().0.data.len(), 1572);
    let request = owner_tx(config().safe, &data);
    let vaults = held_vault().vaults;
    let options = intent_options(&request, OWNER, NOW, &vaults)
        .unwrap()
        .unwrap();
    let derived = options
        .chips
        .iter()
        .find(|chip| chip.kind == ChipKind::Derived)
        .unwrap();
    assert_eq!(derived.label, "Replace your vault's guardian");
    let new = NEW_GUARDIAN.to_checksum(None);
    assert_eq!(
        options.does,
        format!("It replaces your vault's guardian with {new}.")
    );
    assert_eq!(options.row, format!("New guardian {new}"));
    assert!(intent_for_choice(&request, OWNER, NOW, &vaults, "decoy_validate").is_ok());
}

#[test]
fn only_the_exact_replacement_of_an_owned_vault_is_named_as_one() {
    let c = config();
    let (tx, _) = replacement();
    let held = held_vault().vaults;
    let generic = |to: Address, data: &[u8], vaults: &[VaultRef]| {
        let label = derived_label(&owner_tx(to, data), OWNER, vaults);
        assert!(label.starts_with("Something else: call "), "{label}");
    };
    let ok = replacement_exec_ok();
    generic(c.safe, &ok, &[]);
    generic(c.safe, &ok, &guarded_vault().vaults);
    generic(FRIEND, &ok, &held);
    let mut other_chain = held.clone();
    other_chain[0].chain_id = 8_453;
    generic(c.safe, &ok, &other_chain);
    generic(
        c.safe,
        &replacement_exec(&tx, FRIEND, 1, 0, Address::ZERO),
        &held,
    );
    generic(
        c.safe,
        &replacement_exec(&tx, tx.to, 0, 0, Address::ZERO),
        &held,
    );
    generic(
        c.safe,
        &replacement_exec(&tx, tx.to, 1, 1, Address::ZERO),
        &held,
    );
    generic(c.safe, &replacement_exec(&tx, tx.to, 1, 0, FRIEND), &held);
    generic(
        c.safe,
        &with_signatures(replacement_exec_ok(), &[27, 1]),
        &held,
    );
    let mut changed = tx.clone();
    let last = changed.data.len() - 40;
    changed.data[last] ^= 1;
    generic(
        c.safe,
        &replacement_exec(&changed, tx.to, 1, 0, Address::ZERO),
        &held,
    );
}

#[test]
fn an_owned_vaults_actions_are_named_only_for_the_owners_own_account() {
    let c = config();
    let vaults = held_vault().vaults;
    for request in [
        owner_tx(c.safe, &replacement_exec_ok()),
        queue_request(FRIEND, 1, vec![]),
        owner_tx(c.delay, &sel("skipExpired()")),
    ] {
        let label = derived_label(&request, FRIEND, &vaults);
        assert!(label.starts_with("Something else: call "), "{label}");
    }
}
