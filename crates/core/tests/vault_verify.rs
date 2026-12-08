//! Every check of `vault_verify`, each broken in turn, and the read calls that feed it.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use alloy_primitives::{Address, U256, address, hex, keccak256};
use vigil_core::vault::{
    VaultConfig, VaultError, VaultField, VaultParams, VaultSnapshot, expected_canceller_code,
    vault_plan, vault_read_calls, vault_verify,
};

const OWNER: Address = address!("f39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const GUARDIAN: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");
const STRANGER: Address = address!("3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");
const SENTINEL: Address = address!("0000000000000000000000000000000000000001");

fn config() -> VaultConfig {
    let mut salt = vec![0u8; 32];
    salt[31] = 1;
    vault_plan(&VaultParams {
        chain_id: 84_532,
        owner: OWNER,
        guardian: GUARDIAN,
        cooldown_secs: 86_400,
        salt,
    })
    .unwrap()
    .config
}

fn word(value: U256) -> Vec<u8> {
    value.to_be_bytes::<32>().to_vec()
}

fn addr(a: Address) -> Vec<u8> {
    a.into_word().to_vec()
}

fn bytes32(value: Vec<u8>) -> Vec<u8> {
    // `getStorageAt` returns `bytes`: offset, length, data.
    [word(U256::from(32)), word(U256::from(32)), value].concat()
}

fn addresses(list: &[Address]) -> Vec<u8> {
    let mut out = word(U256::from(32));
    out.extend(word(U256::from(list.len())));
    for a in list {
        out.extend(addr(*a));
    }
    out
}

fn page(list: &[Address]) -> Vec<u8> {
    let mut out = word(U256::from(64));
    out.extend(addr(SENTINEL));
    out.extend(word(U256::from(list.len())));
    for a in list {
        out.extend(addr(*a));
    }
    out
}

const PROXY_CODE: &str = "608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033";

fn healthy(c: &VaultConfig) -> VaultSnapshot {
    let delay_code = [
        hex!("363d3d373d3d3d363d73").as_slice(),
        address!("d54895B1121A2eE3f37b502F507631FA1331BED6").as_slice(),
        &hex!("5af43d82803e903d91602b57fd5bf3"),
    ]
    .concat();
    VaultSnapshot {
        results: vec![
            hex::decode(PROXY_CODE).unwrap(),
            delay_code,
            expected_canceller_code(c.safe, c.delay, c.guardian),
            bytes32(addr(address!("29fcB43b46531BcA003ddC8FCB67FFE91900C762"))),
            addresses(&[c.guardian, c.owner]),
            word(U256::from(2)),
            page(&[c.canceller, c.delay]),
            bytes32(vec![0; 32]),
            bytes32(addr(address!("fd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99"))),
            addr(c.safe),
            addr(c.safe),
            addr(c.safe),
            addr(Address::ZERO),
            word(U256::from(c.cooldown_secs)),
            word(U256::from(c.expiration_secs)),
            page(&[c.owner]),
        ],
    }
}

fn field(c: &VaultConfig, change: impl FnOnce(&mut Vec<Vec<u8>>)) -> VaultError {
    let mut snapshot = healthy(c);
    change(&mut snapshot.results);
    vault_verify(c, &snapshot).unwrap_err()
}

fn mismatch(field: VaultField) -> VaultError {
    VaultError::Mismatch { field }
}

#[test]
fn a_correct_vault_verifies() {
    let c = config();
    vault_verify(&c, &healthy(&c)).unwrap();
}

#[test]
fn read_calls_cover_the_snapshot_in_order() {
    let c = config();
    let calls = vault_read_calls(&c);
    assert_eq!(calls.len(), healthy(&c).results.len());
    // The first three read code, which is a call with no data.
    assert_eq!(calls[0].to, c.safe);
    assert!(calls[0].data.is_empty());
    assert_eq!(calls[1].to, c.delay);
    assert_eq!(calls[2].to, c.canceller);
    assert!(calls[..3].iter().all(|call| call.data.is_empty()));
    assert!(
        calls[3..]
            .iter()
            .all(|call| !call.data.is_empty() && call.value.is_zero())
    );
    assert_eq!(&calls[4].data, &keccak256("getOwners()")[..4]);
    assert_eq!(&calls[5].data, &keccak256("getThreshold()")[..4]);
    assert_eq!(&calls[9].data, &keccak256("owner()")[..4]);
    assert_eq!(calls[9].to, c.delay);
}

#[test]
fn each_difference_names_its_field() {
    let c = config();
    assert_eq!(
        field(&c, |r| r[0] = Vec::new()),
        mismatch(VaultField::NotDeployed)
    );
    assert_eq!(
        field(&c, |r| r[1] = Vec::new()),
        mismatch(VaultField::NotDeployed)
    );
    assert_eq!(
        field(&c, |r| r[2] = Vec::new()),
        mismatch(VaultField::NotDeployed)
    );
    assert_eq!(
        field(&c, |r| r[0] = vec![1, 2, 3]),
        mismatch(VaultField::ProxyCode)
    );
    assert_eq!(
        field(&c, |r| r[3] = bytes32(addr(STRANGER))),
        mismatch(VaultField::Singleton)
    );
    assert_eq!(
        field(&c, |r| r[8] = bytes32(addr(STRANGER))),
        mismatch(VaultField::FallbackHandler)
    );
    assert_eq!(
        field(&c, |r| r[4] = addresses(&[c.guardian, c.owner, STRANGER])),
        mismatch(VaultField::Owners)
    );
    assert_eq!(
        field(&c, |r| r[4] = addresses(&[c.owner])),
        mismatch(VaultField::Owners)
    );
    assert_eq!(
        field(&c, |r| r[4] = addresses(&[c.owner, c.owner])),
        mismatch(VaultField::Owners)
    );
    assert_eq!(
        field(&c, |r| r[4] = addresses(&[c.owner, STRANGER])),
        mismatch(VaultField::Owners)
    );
    assert_eq!(
        field(&c, |r| r[5] = word(U256::ONE)),
        mismatch(VaultField::Threshold)
    );
    assert_eq!(
        field(&c, |r| r[7] = bytes32(addr(STRANGER))),
        mismatch(VaultField::Guard)
    );
    assert_eq!(
        field(&c, |r| r[6] = page(&[c.delay])),
        mismatch(VaultField::Modules)
    );
    assert_eq!(
        field(&c, |r| r[6] = page(&[c.delay, c.canceller, STRANGER])),
        mismatch(VaultField::Modules)
    );
    assert_eq!(
        field(&c, |r| r[6] = page(&[c.delay, STRANGER])),
        mismatch(VaultField::Modules)
    );
    assert_eq!(
        field(&c, |r| r[1] = vec![0x60; 45]),
        mismatch(VaultField::DelayCode)
    );
    assert_eq!(
        field(&c, |r| r[9] = addr(STRANGER)),
        mismatch(VaultField::DelayOwner)
    );
    assert_eq!(
        field(&c, |r| r[10] = addr(STRANGER)),
        mismatch(VaultField::DelayAvatar)
    );
    assert_eq!(
        field(&c, |r| r[11] = addr(STRANGER)),
        mismatch(VaultField::DelayTarget)
    );
    assert_eq!(
        field(&c, |r| r[12] = addr(STRANGER)),
        mismatch(VaultField::DelayGuard)
    );
    assert_eq!(
        field(&c, |r| r[13] = word(U256::ZERO)),
        mismatch(VaultField::DelayCooldown)
    );
    assert_eq!(
        field(&c, |r| r[14] = word(U256::from(1))),
        mismatch(VaultField::DelayExpiration)
    );
    assert_eq!(
        field(&c, |r| r[15] = page(&[c.owner, STRANGER])),
        mismatch(VaultField::DelayModules)
    );
    assert_eq!(
        field(&c, |r| r[15] = page(&[])),
        mismatch(VaultField::DelayModules)
    );
    assert_eq!(
        field(&c, |r| r[15] = page(&[STRANGER])),
        mismatch(VaultField::DelayModules)
    );
}

#[test]
fn the_canceller_must_be_byte_equal_to_the_template() {
    let c = config();
    // Wrong guardian inside, and one flipped bit anywhere, are both caught.
    assert_eq!(
        field(&c, |r| r[2] =
            expected_canceller_code(c.safe, c.delay, STRANGER)),
        mismatch(VaultField::CancellerCode)
    );
    let good = expected_canceller_code(c.safe, c.delay, c.guardian);
    for position in [0, 100, good.len() / 2, good.len() - 1] {
        assert_eq!(
            field(&c, |r| {
                let mut code = good.clone();
                code[position] ^= 1;
                r[2] = code;
            }),
            mismatch(VaultField::CancellerCode)
        );
    }
    assert_eq!(
        field(&c, |r| r[2] = [good.clone(), vec![0]].concat()),
        mismatch(VaultField::CancellerCode)
    );
}

#[test]
fn garbled_results_are_mismatches_not_panics() {
    let c = config();
    for index in 3..16 {
        let error = field(&c, |r| r[index] = vec![0xff; 7]);
        assert!(matches!(error, VaultError::Mismatch { .. }), "{index}");
        let error = field(&c, |r| r[index] = Vec::new());
        assert!(matches!(error, VaultError::Mismatch { .. }), "{index}");
    }
    let mut short = healthy(&c);
    short.results.pop();
    assert!(vault_verify(&c, &short).is_err());
    let mut long = healthy(&c);
    long.results.push(Vec::new());
    assert!(vault_verify(&c, &long).is_err());
}

#[test]
fn an_unsupported_chain_is_refused_before_anything_is_read() {
    let mut c = config();
    c.chain_id = 1;
    assert_eq!(
        vault_verify(&c, &healthy(&c)).unwrap_err(),
        VaultError::UnsupportedChain
    );
    assert!(vault_read_calls(&c).is_empty());
}
