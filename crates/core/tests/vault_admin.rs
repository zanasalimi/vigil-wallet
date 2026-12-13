//! Replacing the guardian: the one admin change the core builds itself.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use alloy_primitives::{Address, U256, address, keccak256};
use proptest::prelude::*;
use vigil_core::decode::{Call, decode_calldata};
use vigil_core::policy::{ReasonCode, SignError};
use vigil_core::vault::{
    AdminIntent, MULTISEND_CALL_ONLY, Operation, SINGLETON_FACTORY, SafeTx, VaultConfig,
    VaultParams, replace_guardian_request, replace_guardian_request_matching,
    replace_guardian_request_with, vault_plan,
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

mod matching {
    use super::*;

    const OTHER: Address = address!("90F79bf6EB2c4f870365E785982E1f101E927f1C");

    struct Fixture {
        c: VaultConfig,
        owners: [Address; 2],
        modules: [Address; 2],
        proposed: SafeTx,
    }

    fn fixture() -> Fixture {
        let c = config();
        let owners = [GUARDIAN, OWNER];
        let modules = [c.canceller, c.delay];
        let proposed = replace_guardian_request(&c, &owners, &modules, NEW_GUARDIAN, U256::from(3))
            .unwrap()
            .tx;
        Fixture {
            c,
            owners,
            modules,
            proposed,
        }
    }

    fn check(f: &Fixture, proposed: &SafeTx) -> Result<(), SignError> {
        replace_guardian_request_matching(
            &f.c,
            &f.owners,
            &f.modules,
            NEW_GUARDIAN,
            U256::from(3),
            proposed,
        )
        .map(|_| ())
    }

    #[test]
    fn the_owners_own_transaction_is_accepted_with_a_ticket_for_it() {
        let f = fixture();
        let built = replace_guardian_request_matching(
            &f.c,
            &f.owners,
            &f.modules,
            NEW_GUARDIAN,
            U256::from(3),
            &f.proposed,
        )
        .unwrap();
        assert_eq!(built.tx, f.proposed);
        assert!(built.ticket.authorises(&f.proposed));
        assert_eq!(built.config.guardian, NEW_GUARDIAN);
    }

    #[test]
    fn any_salt_the_owner_chose_is_accepted_when_the_rest_is_consistent() {
        let f = fixture();
        for bytes in [[1u8; 32], [2u8; 32], [0xff; 32]] {
            let own = replace_guardian_request_with(
                &f.c,
                &f.owners,
                &f.modules,
                NEW_GUARDIAN,
                U256::from(3),
                &bytes,
            )
            .unwrap();
            let seen = replace_guardian_request_matching(
                &f.c,
                &f.owners,
                &f.modules,
                NEW_GUARDIAN,
                U256::from(3),
                &own.tx,
            )
            .unwrap();
            assert_eq!(seen.config, own.config);
        }
    }

    #[test]
    fn every_changed_byte_is_refused() {
        let f = fixture();
        for at in 0..f.proposed.data.len() {
            let mut tx = f.proposed.clone();
            tx.data[at] ^= 1;
            assert!(check(&f, &tx).is_err(), "byte {at} changed");
        }
    }

    #[test]
    fn other_fields_of_the_transaction_are_refused() {
        let f = fixture();
        let mut other = f.proposed.clone();
        other.nonce = U256::from(4);
        assert!(check(&f, &other).is_err());
        let mut other = f.proposed.clone();
        other.operation = Operation::Call;
        assert!(check(&f, &other).is_err());
        let mut other = f.proposed.clone();
        other.value = U256::from(1);
        assert!(check(&f, &other).is_err());
        let mut other = f.proposed.clone();
        other.to = OTHER;
        assert!(check(&f, &other).is_err());
        let mut other = f.proposed.clone();
        other.safe = OTHER;
        assert!(check(&f, &other).is_err());
        let mut other = f.proposed.clone();
        other.chain_id += 1;
        assert!(check(&f, &other).is_err());
    }

    #[test]
    fn trailing_data_and_truncation_are_refused() {
        let f = fixture();
        let mut longer = f.proposed.clone();
        longer.data.push(0);
        assert!(check(&f, &longer).is_err());
        let mut shorter = f.proposed.clone();
        shorter.data.pop();
        assert!(check(&f, &shorter).is_err());
        let mut empty = f.proposed.clone();
        empty.data.clear();
        assert!(check(&f, &empty).is_err());
    }

    #[test]
    fn a_proposal_for_another_guardian_or_inputs_is_refused() {
        let f = fixture();
        let for_other = replace_guardian_request(&f.c, &f.owners, &f.modules, OTHER, U256::from(3))
            .unwrap()
            .tx;
        assert!(check(&f, &for_other).is_err());
        let swapped = [OWNER, GUARDIAN];
        let refused = replace_guardian_request_matching(
            &f.c,
            &swapped,
            &f.modules,
            NEW_GUARDIAN,
            U256::from(3),
            &f.proposed,
        );
        assert!(refused.is_err(), "another owner order gives other calls");
        let other_module = [f.c.canceller, OTHER];
        let refused = replace_guardian_request_matching(
            &f.c,
            &f.owners,
            &other_module,
            NEW_GUARDIAN,
            U256::from(3),
            &f.proposed,
        );
        assert!(refused.is_err());
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 128, failure_persistence: None, ..ProptestConfig::default() })]

    /// Whatever salt the owner's phone drew, the guardian reads it back out of the batch and rebuilds
    /// the same transaction; any other byte in the batch is refused.
    #[test]
    fn any_salt_round_trips_and_any_edit_is_refused(
        fresh in proptest::array::uniform32(any::<u8>()),
        at in any::<proptest::sample::Index>(),
        flip in 1u8..=255,
    ) {
        let c = config();
        let owners = [GUARDIAN, OWNER];
        let modules = [c.canceller, c.delay];
        let own = replace_guardian_request_with(
            &c, &owners, &modules, NEW_GUARDIAN, U256::from(3), &fresh,
        ).unwrap();
        let seen = replace_guardian_request_matching(
            &c, &owners, &modules, NEW_GUARDIAN, U256::from(3), &own.tx,
        ).unwrap();
        prop_assert_eq!(&seen.tx, &own.tx);
        prop_assert_eq!(&seen.config, &own.config);

        let mut edited = own.tx.clone();
        let position = at.index(edited.data.len());
        edited.data[position] ^= flip;
        prop_assert!(replace_guardian_request_matching(
            &c, &owners, &modules, NEW_GUARDIAN, U256::from(3), &edited,
        ).is_err());
    }
}

#[test]
fn the_new_guardian_cannot_be_one_of_the_vault_contracts_or_the_list_sentinel() {
    let c = config();
    for guardian in [c.safe, c.delay, c.canceller, SENTINEL] {
        let result = replace_guardian_request(
            &c,
            &[GUARDIAN, OWNER],
            &[c.canceller, c.delay],
            guardian,
            U256::ZERO,
        );
        assert!(refused(result.unwrap_err()), "{guardian}");
    }
}
