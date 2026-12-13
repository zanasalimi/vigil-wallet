//! The vault plan against addresses the pinned factories returned on Base Sepolia for the same
//! inputs, and the structure of the one setup transaction.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use alloy_primitives::{Address, U256, address, hex, keccak256};
use vigil_core::decode::{Call, decode_calldata, transaction_fields};
use vigil_core::vault::{
    BASE, BASE_SEPOLIA, MULTICALL3, MULTISEND_CALL_ONLY, Operation, SAFE_PROXY_FACTORY,
    SINGLETON_FACTORY, VaultError, VaultParams, chain_pins, safe_tx_hash, setup_batch,
    setup_safe_tx, setup_transaction, vault_plan,
};

const OWNER: Address = address!("f39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const GUARDIAN: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");

fn params() -> VaultParams {
    let mut salt = vec![0u8; 32];
    salt[31] = 1;
    VaultParams {
        chain_id: BASE_SEPOLIA,
        owner: OWNER,
        guardian: GUARDIAN,
        cooldown_secs: 86_400,
        salt,
    }
}

#[test]
fn predicts_the_addresses_the_factories_return() {
    let plan = vault_plan(&params()).unwrap();
    assert_eq!(
        plan.config.safe,
        address!("B0d543191779654E8149967D62b529be877b36Dc")
    );
    assert_eq!(
        plan.config.delay,
        address!("14D6dD741260822E0A3476459D4E31452b248991")
    );
    assert_eq!(
        plan.config.canceller,
        address!("58810fB7e6126229990ACD213a76dc0cED06Cc89")
    );
    assert_eq!(plan.config.owner, OWNER);
    assert_eq!(plan.config.guardian, GUARDIAN);
    assert_eq!(plan.config.cooldown_secs, 86_400);
    assert_eq!(plan.config.expiration_secs, 604_800);
    assert_eq!(plan.gas_reserve, U256::from(500_000_000_000_000_u64));
    assert_eq!(plan.gas_limit, chain_pins(BASE_SEPOLIA).unwrap().gas_limit);
}

#[test]
fn the_plan_is_the_same_on_both_chains_but_for_the_chain() {
    let base = vault_plan(&VaultParams {
        chain_id: BASE,
        ..params()
    })
    .unwrap();
    let sepolia = vault_plan(&params()).unwrap();
    assert_eq!(base.config.safe, sepolia.config.safe);
    assert_eq!(base.config.chain_id, BASE);
}

#[test]
fn rejects_what_cannot_be_a_vault() {
    let bad = |p: VaultParams| vault_plan(&p).unwrap_err();
    assert_eq!(
        bad(VaultParams {
            chain_id: 1,
            ..params()
        }),
        VaultError::UnsupportedChain
    );
    assert_eq!(
        bad(VaultParams {
            cooldown_secs: 3_600,
            ..params()
        }),
        VaultError::CooldownNotAllowed
    );
    assert_eq!(
        bad(VaultParams {
            cooldown_secs: 0,
            ..params()
        }),
        VaultError::CooldownNotAllowed
    );
    assert_eq!(
        bad(VaultParams {
            guardian: OWNER,
            ..params()
        }),
        VaultError::SameOwner
    );
    assert_eq!(
        bad(VaultParams {
            owner: Address::ZERO,
            ..params()
        }),
        VaultError::BadAddress
    );
    assert_eq!(
        bad(VaultParams {
            guardian: Address::ZERO,
            ..params()
        }),
        VaultError::BadAddress
    );
    assert_eq!(
        bad(VaultParams {
            salt: vec![1; 31],
            ..params()
        }),
        VaultError::BadSalt
    );
    assert_eq!(
        bad(VaultParams {
            salt: vec![1; 33],
            ..params()
        }),
        VaultError::BadSalt
    );
    // 48 hours is allowed.
    vault_plan(&VaultParams {
        cooldown_secs: 172_800,
        ..params()
    })
    .unwrap();
}

#[test]
fn salt_and_participants_change_every_address() {
    let a = vault_plan(&params()).unwrap().config;
    let b = vault_plan(&VaultParams {
        salt: vec![2; 32],
        ..params()
    })
    .unwrap()
    .config;
    assert_ne!(
        (a.safe, a.delay, a.canceller),
        (b.safe, b.delay, b.canceller)
    );
    let c = vault_plan(&VaultParams {
        guardian: address!("3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"),
        ..params()
    })
    .unwrap()
    .config;
    assert_eq!(a.safe, c.safe);
    assert_ne!(a.canceller, c.canceller);
}

#[test]
fn the_setup_safe_transaction_enables_both_modules_and_the_guardian() {
    let plan = vault_plan(&params()).unwrap();
    let tx = setup_safe_tx(&plan);
    assert_eq!(tx.nonce, U256::ZERO);
    assert_eq!(tx.safe, plan.config.safe);
    assert_eq!(tx.to, MULTISEND_CALL_ONLY);
    assert_eq!(tx.operation, Operation::DelegateCall);
    let Call::MultiSend { txs } = decode_calldata(&tx.data) else {
        panic!("not a multiSend");
    };
    let sel = |sig: &str| keccak256(sig)[..4].to_vec();
    let word = |a: Address| a.into_word().to_vec();
    let expect = [
        (
            plan.config.safe,
            [sel("enableModule(address)"), word(plan.config.delay)].concat(),
        ),
        (
            plan.config.safe,
            [sel("enableModule(address)"), word(plan.config.canceller)].concat(),
        ),
        (
            plan.config.delay,
            [sel("enableModule(address)"), word(OWNER)].concat(),
        ),
        (
            plan.config.safe,
            [
                sel("addOwnerWithThreshold(address,uint256)"),
                word(GUARDIAN),
                U256::from(2).to_be_bytes::<32>().to_vec(),
            ]
            .concat(),
        ),
    ];
    assert_eq!(txs.len(), expect.len());
    for (tx, (to, _)) in txs.iter().zip(&expect) {
        assert_eq!(tx.operation, 0);
        assert_eq!(tx.to, *to);
        assert_eq!(tx.value, U256::ZERO);
    }
    // The packed bytes are exactly the four calls and nothing else.
    let packed_len: usize = expect.iter().map(|(_, data)| 85 + data.len()).sum();
    assert_eq!(tx.data.len(), 4 + 64 + packed_len.div_ceil(32) * 32);
    for (_, data) in &expect {
        assert!(tx.data.windows(data.len()).any(|w| w == data.as_slice()));
    }
}

#[test]
fn the_batch_calls_the_five_contracts_in_order() {
    let p = params();
    let plan = vault_plan(&p).unwrap();
    let signature = [7u8; 65];
    let call = setup_batch(&plan, &p.salt, &signature).unwrap();
    assert_eq!(call.to, MULTICALL3);
    assert_eq!(call.value, plan.gas_reserve);
    assert_eq!(&call.data[..4], hex!("174dea71"));
    let Call::Multicall { calls } = decode_calldata(&call.data) else {
        panic!("not a Multicall3 batch");
    };
    let targets: Vec<_> = calls.iter().map(|c| c.target).collect();
    assert_eq!(
        targets,
        [
            Some(SAFE_PROXY_FACTORY),
            Some(address!("000000000000aDdB49795b0f9bA5BC298cDda236")),
            Some(SINGLETON_FACTORY),
            Some(plan.config.safe),
            Some(GUARDIAN),
        ]
    );
    let values: Vec<_> = calls.iter().map(|c| c.value).collect();
    assert_eq!(
        values,
        [
            Some(U256::ZERO),
            Some(U256::ZERO),
            Some(U256::ZERO),
            Some(U256::ZERO),
            Some(plan.gas_reserve)
        ]
    );
    // The nonce-0 transaction carries the owner's signature as given.
    assert!(call.data.windows(65).any(|w| w == signature));
    // Calldata lengths: batches signed with different signatures differ only in those bytes.
    let other = setup_batch(&plan, &p.salt, &[8u8; 65]).unwrap();
    assert_eq!(other.data.len(), call.data.len());
}

#[test]
fn the_unsigned_transaction_is_a_plain_eip1559_batch() {
    let p = params();
    let plan = vault_plan(&p).unwrap();
    let raw = setup_transaction(
        &plan,
        &p.salt,
        &[7u8; 65],
        5,
        U256::from(2_000_000_000_u64),
        U256::from(1_000_000_u64),
    )
    .unwrap();
    assert_eq!(raw[0], 0x02);
    let fields = transaction_fields(&raw).unwrap();
    assert_eq!(fields.to, Some(MULTICALL3));
    assert_eq!(fields.value, plan.gas_reserve);
    assert_eq!(fields.nonce, 5);
    assert_eq!(fields.gas_limit, plan.gas_limit);
    assert_eq!(fields.max_fee_per_gas, U256::from(2_000_000_000_u64));
    assert_eq!(
        fields.max_priority_fee_per_gas,
        Some(U256::from(1_000_000_u64))
    );
    assert_eq!(fields.chain_id, BASE_SEPOLIA);
}

#[test]
fn the_nonce_zero_hash_depends_on_the_plan_only() {
    let plan = vault_plan(&params()).unwrap();
    assert_eq!(
        safe_tx_hash(&setup_safe_tx(&plan)),
        safe_tx_hash(&setup_safe_tx(&plan))
    );
    let other = vault_plan(&VaultParams {
        salt: vec![9; 32],
        ..params()
    })
    .unwrap();
    assert_ne!(
        safe_tx_hash(&setup_safe_tx(&plan)),
        safe_tx_hash(&setup_safe_tx(&other))
    );
}
