//! Replacing the guardian: the one admin change the core builds itself.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use alloy_primitives::{Address, U256, address, keccak256};
use vigil_core::decode::{Call, decode_calldata};
use vigil_core::policy::{ReasonCode, SignError};
use vigil_core::vault::{
    AdminIntent, MULTISEND_CALL_ONLY, Operation, SINGLETON_FACTORY, SafeTx, VaultConfig,
    VaultParams, replace_guardian_request, replace_guardian_request_with, vault_plan,
};

const OWNER: Address = address!("f39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const GUARDIAN: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");
const NEW_GUARDIAN: Address = address!("3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");
const SENTINEL: Address = address!("0000000000000000000000000000000000000001");

fn config() -> VaultConfig {
    vault_plan(&VaultParams {
        chain_id: 84_532,
        owner: OWNER,
        guardian: GUARDIAN,
        cooldown_secs: 86_400,
        salt: vec![1; 32],
    })
    .unwrap()
    .config
}

fn word(a: Address) -> Vec<u8> {
    a.into_word().to_vec()
}

fn sel(signature: &str) -> Vec<u8> {
    keccak256(signature)[..4].to_vec()
}

#[test]
fn the_replacement_swaps_the_owner_and_the_canceller_in_one_batch() {
    let c = config();
    let owners = [GUARDIAN, OWNER];
    let modules = [c.canceller, c.delay];
    let result =
        replace_guardian_request(&c, &owners, &modules, NEW_GUARDIAN, U256::from(3)).unwrap();
    let tx = &result.tx;
    assert_eq!(tx.safe, c.safe);
    assert_eq!(tx.to, MULTISEND_CALL_ONLY);
    assert_eq!(tx.operation, Operation::DelegateCall);
    assert_eq!(tx.nonce, U256::from(3));
    assert_eq!(tx.value, U256::ZERO);

    let new = &result.config;
    assert_eq!(new.guardian, NEW_GUARDIAN);
    assert_ne!(new.canceller, c.canceller);
    assert_eq!((new.safe, new.delay, new.owner), (c.safe, c.delay, c.owner));
    assert_eq!(
        (new.cooldown_secs, new.expiration_secs),
        (c.cooldown_secs, c.expiration_secs)
    );

    let Call::MultiSend { txs } = decode_calldata(&tx.data) else {
        panic!("not a batch");
    };
    assert_eq!(txs.len(), 4);
    assert!(txs.iter().all(|t| t.operation == 0 && t.value.is_zero()));
    assert_eq!(txs[0].to, c.safe); // disableModule(SENTINEL, old canceller)
    assert_eq!(txs[1].to, c.safe); // swapOwner(SENTINEL, old, new)
    assert_eq!(txs[2].to, SINGLETON_FACTORY);
    assert_eq!(txs[3].to, c.safe); // enableModule(new canceller)

    let disable = [
        sel("disableModule(address,address)"),
        word(SENTINEL),
        word(c.canceller),
    ]
    .concat();
    let swap = [
        sel("swapOwner(address,address,address)"),
        word(SENTINEL),
        word(GUARDIAN),
        word(NEW_GUARDIAN),
    ]
    .concat();
    let enable = [sel("enableModule(address)"), word(new.canceller)].concat();
    for part in [disable, swap, enable] {
        assert!(tx.data.windows(part.len()).any(|w| w == part.as_slice()));
    }
}

#[test]
fn the_previous_entries_come_from_the_list_order() {
    let c = config();
    // Owner first: the guardian's predecessor is the owner. Delay first: the canceller's is the delay.
    let result = replace_guardian_request(
        &c,
        &[OWNER, GUARDIAN],
        &[c.delay, c.canceller],
        NEW_GUARDIAN,
        U256::ZERO,
    )
    .unwrap();
    let swap = [
        sel("swapOwner(address,address,address)"),
        word(OWNER),
        word(GUARDIAN),
        word(NEW_GUARDIAN),
    ]
    .concat();
    let disable = [
        sel("disableModule(address,address)"),
        word(c.delay),
        word(c.canceller),
    ]
    .concat();
    for part in [swap, disable] {
        assert!(
            result
                .tx
                .data
                .windows(part.len())
                .any(|w| w == part.as_slice())
        );
    }
}

#[test]
fn the_ticket_matches_exactly_the_transaction_it_was_made_with() {
    let c = config();
    let result = replace_guardian_request(
        &c,
        &[GUARDIAN, OWNER],
        &[c.canceller, c.delay],
        NEW_GUARDIAN,
        U256::from(3),
    )
    .unwrap();
    assert_eq!(
        result.ticket.intent(),
        AdminIntent::ReplaceGuardian {
            old: GUARDIAN,
            new: NEW_GUARDIAN
        }
    );
    assert!(result.ticket.authorises(&result.tx));
    let tweaks: Vec<SafeTx> = vec![
        SafeTx {
            nonce: U256::from(4),
            ..result.tx.clone()
        },
        SafeTx {
            safe: OWNER,
            ..result.tx.clone()
        },
        SafeTx {
            chain_id: 8_453,
            ..result.tx.clone()
        },
        SafeTx {
            to: OWNER,
            ..result.tx.clone()
        },
        SafeTx {
            value: U256::ONE,
            ..result.tx.clone()
        },
        SafeTx {
            operation: Operation::Call,
            ..result.tx.clone()
        },
        SafeTx {
            data: [result.tx.data.clone(), vec![0]].concat(),
            ..result.tx.clone()
        },
    ];
    for tweak in tweaks {
        assert!(!result.ticket.authorises(&tweak));
    }
}

#[test]
fn a_different_nonce_gives_a_different_canceller() {
    let c = config();
    let make = |nonce: u64| {
        replace_guardian_request(
            &c,
            &[GUARDIAN, OWNER],
            &[c.canceller, c.delay],
            NEW_GUARDIAN,
            U256::from(nonce),
        )
        .unwrap()
        .config
        .canceller
    };
    assert_ne!(make(1), make(2));
}

fn refused(error: SignError) -> bool {
    matches!(error, SignError::Refused { reasons } if reasons == vec![ReasonCode::MalformedInput])
}

#[test]
fn what_is_not_this_vault_is_refused() {
    let c = config();
    let good_owners = [GUARDIAN, OWNER];
    let good_modules = [c.canceller, c.delay];
    let run = |owners: &[Address], modules: &[Address], guardian: Address| {
        replace_guardian_request(&c, owners, modules, guardian, U256::ZERO)
    };
    assert!(refused(
        run(&[OWNER], &good_modules, NEW_GUARDIAN).unwrap_err()
    ));
    assert!(refused(
        run(
            &[GUARDIAN, OWNER, NEW_GUARDIAN],
            &good_modules,
            NEW_GUARDIAN
        )
        .unwrap_err()
    ));
    assert!(refused(
        run(&[GUARDIAN, NEW_GUARDIAN], &good_modules, NEW_GUARDIAN).unwrap_err()
    ));
    assert!(refused(
        run(&good_owners, &[c.delay], NEW_GUARDIAN).unwrap_err()
    ));
    assert!(refused(
        run(&good_owners, &[c.delay, NEW_GUARDIAN], NEW_GUARDIAN).unwrap_err()
    ));
    assert!(refused(
        run(
            &good_owners,
            &[c.canceller, c.delay, NEW_GUARDIAN],
            NEW_GUARDIAN
        )
        .unwrap_err()
    ));
    // The new guardian cannot be the owner, the old guardian or nobody.
    assert!(refused(
        run(&good_owners, &good_modules, OWNER).unwrap_err()
    ));
    assert!(refused(
        run(&good_owners, &good_modules, GUARDIAN).unwrap_err()
    ));
    assert!(refused(
        run(&good_owners, &good_modules, Address::ZERO).unwrap_err()
    ));
    let mut elsewhere = c.clone();
    elsewhere.chain_id = 1;
    assert!(
        replace_guardian_request(
            &elsewhere,
            &good_owners,
            &good_modules,
            NEW_GUARDIAN,
            U256::ZERO
        )
        .is_err()
    );
}

#[test]
fn a_retry_deploys_a_canceller_at_another_address() {
    // The deployer refuses code that is already there. Anyone who sees the transaction can
    // deploy the same canceller first and make it fail, and a retry that was identical would
    // fail the same way for ever.
    let c = config();
    let owners = [GUARDIAN, OWNER];
    let modules = [c.canceller, c.delay];
    let first =
        replace_guardian_request(&c, &owners, &modules, NEW_GUARDIAN, U256::from(3)).unwrap();
    let again =
        replace_guardian_request(&c, &owners, &modules, NEW_GUARDIAN, U256::from(3)).unwrap();
    assert_ne!(first.config.canceller, again.config.canceller);
    assert_ne!(first.tx.data, again.tx.data);
}

#[test]
fn given_bytes_make_the_same_replacement_and_other_bytes_another() {
    let c = config();
    let owners = [GUARDIAN, OWNER];
    let modules = [c.canceller, c.delay];
    let build = |bytes: [u8; 32]| {
        replace_guardian_request_with(&c, &owners, &modules, NEW_GUARDIAN, U256::from(3), &bytes)
            .unwrap()
    };
    assert_eq!(build([1; 32]).tx, build([1; 32]).tx);
    assert_ne!(
        build([1; 32]).config.canceller,
        build([2; 32]).config.canceller
    );
}
