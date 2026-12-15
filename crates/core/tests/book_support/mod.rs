#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "shared test helpers: each test binary uses a subset and a bad fixture should fail the test"
)]

//! Books built from real pairings: two phones run the exchange, and each end's record goes into
//! a book with the key it would use.

use alloy_primitives::{Address, B256, U256, address, hex};

use crate::pairing_support::{Phones, confirm_both, phones, run, untouched};
use vigil_core::pairing::{
    GuardianKey, PairKey, PairedRecord, PairingBook, PairingId, VaultKey, VaultPin,
};
use vigil_core::vault::{
    VaultConfig, VaultParams, VaultSnapshot, expected_canceller_code, vault_plan,
};

pub const CHAIN: u64 = 84_532;

pub struct Pairing {
    pub phones: Phones,
    pub owner: PairedRecord,
    pub guardian: PairedRecord,
}

/// The two records of one honest exchange between the phones keyed by these seeds.
pub fn pairing(owner_seed: u8, guardian_seed: u8) -> Pairing {
    let mut phones = phones(owner_seed, guardian_seed);
    run(&mut phones, untouched).unwrap();
    let (owner, guardian) = confirm_both(&mut phones);
    Pairing {
        phones,
        owner,
        guardian,
    }
}

pub fn id(record: &PairedRecord) -> PairingId {
    PairingId(record.transcript)
}

pub fn owner_key() -> PairKey {
    PairKey::Account { index: 0 }
}

pub fn guardian_key(record: &PairedRecord, index: u8) -> PairKey {
    PairKey::Guardian {
        key: GuardianKey::Tree { index },
        address: record.own,
    }
}

pub fn salt(n: u8) -> B256 {
    B256::repeat_byte(n)
}

/// The vault both ends of `record` would build with `salt`.
pub fn planned(record: &PairedRecord, salt: B256) -> VaultConfig {
    let (owner, guardian) = match record.role {
        vigil_core::pairing::PairRole::Main => (record.own, record.peer),
        vigil_core::pairing::PairRole::Guardian => (record.peer, record.own),
    };
    vault_plan(&VaultParams {
        chain_id: record.params.chain_id,
        owner,
        guardian,
        cooldown_secs: record.params.cooldown_secs,
        salt: salt.to_vec(),
    })
    .unwrap()
    .config
}

pub fn pin_of(config: &VaultConfig) -> VaultPin {
    VaultPin {
        chain_id: config.chain_id,
        safe: config.safe,
        delay: config.delay,
        canceller: config.canceller,
        guardian: config.guardian,
        owner: config.owner,
    }
}

pub fn key_of(pin: &VaultPin) -> VaultKey {
    VaultKey {
        chain_id: pin.chain_id,
        safe: pin.safe,
    }
}

/// An owner book holding one checked vault of `record`, planned with `salt`.
pub fn owning(book: &PairingBook, record: &PairedRecord, salt_byte: u8) -> (PairingBook, VaultPin) {
    let book = book.paired(record.clone(), owner_key()).unwrap();
    let book = book.planned(&id(record), salt(salt_byte)).unwrap();
    let config = planned(record, salt(salt_byte));
    let book = book.provisional(&id(record), pin_of(&config)).unwrap();
    let book = book
        .verified(key_of(&pin_of(&config)), &healthy(&config))
        .unwrap();
    (book, pin_of(&config))
}

/// A guardian book holding one checked vault of `record` with guardian key `index`.
pub fn guarding(
    book: &PairingBook,
    record: &PairedRecord,
    index: u8,
    salt_byte: u8,
) -> (PairingBook, VaultPin) {
    let book = book
        .paired(record.clone(), guardian_key(record, index))
        .unwrap();
    let config = planned(record, salt(salt_byte));
    let book = book.provisional(&id(record), pin_of(&config)).unwrap();
    let book = book
        .verified(key_of(&pin_of(&config)), &healthy(&config))
        .unwrap();
    (book, pin_of(&config))
}

pub fn config_of(pin: &VaultPin, cooldown_secs: u32) -> VaultConfig {
    VaultConfig {
        chain_id: pin.chain_id,
        safe: pin.safe,
        delay: pin.delay,
        canceller: pin.canceller,
        owner: pin.owner,
        guardian: pin.guardian,
        cooldown_secs,
        expiration_secs: 604_800,
    }
}

fn word(value: U256) -> Vec<u8> {
    value.to_be_bytes::<32>().to_vec()
}

fn addr(a: Address) -> Vec<u8> {
    a.into_word().to_vec()
}

fn bytes32(value: Vec<u8>) -> Vec<u8> {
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
    out.extend(addr(address!("0000000000000000000000000000000000000001")));
    out.extend(word(U256::from(list.len())));
    for a in list {
        out.extend(addr(*a));
    }
    out
}

const PROXY_CODE: &str = "608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033";

/// What the chain answers for a vault that is exactly `c`.
pub fn healthy(c: &VaultConfig) -> VaultSnapshot {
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
