//! The Safe and Delay hashes and calls, checked against values the pinned contracts returned
//! on Base Sepolia (`getTransactionHash` of the 1.4.1 singleton and of the 1.0.1 Delay).
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use alloy_primitives::{Address, B256, U256, address, b256, hex, keccak256};
use k256::ecdsa::SigningKey;
use proptest::prelude::*;
use vigil_core::policy::SignError;
use vigil_core::vault::{
    DelayItem, MultiSendCall, Operation, SafeSignature, SafeTx, delay_item_hash,
    multi_send_calldata, safe_exec_call, safe_tx_hash,
};

const SINGLETON: Address = address!("29fcB43b46531BcA003ddC8FCB67FFE91900C762");
const MULTISEND: Address = address!("9641d764fc13c8B624c04430C7356C1C7C8102e2");
const RECIPIENT: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");
const TRANSFER: &str = "a9059cbb000000000000000000000000f39fd6e51aad88f6f4ce6ab8827279cfffb922660000000000000000000000000000000000000000000000000000000000000005";

fn tx(to: Address, value: U256, data: &str, operation: Operation, nonce: U256) -> SafeTx {
    SafeTx {
        chain_id: 84_532,
        safe: SINGLETON,
        to,
        value,
        data: hex::decode(data).unwrap(),
        operation,
        nonce,
    }
}

#[test]
fn safe_tx_hash_matches_the_deployed_singleton() {
    let cases = [
        (
            tx(
                RECIPIENT,
                U256::from(10).pow(U256::from(18)),
                "",
                Operation::Call,
                U256::ZERO,
            ),
            b256!("18308a0c26e33f4763185027cc06c4fe18b277eb9b4c362a6c1f5a1f436b5bd9"),
        ),
        (
            tx(
                RECIPIENT,
                U256::ZERO,
                TRANSFER,
                Operation::Call,
                U256::from(7),
            ),
            b256!("61fca0569f826f5b1a0347079e8a50ed3edd3051dbc6b6ab14a6cf5c232390e6"),
        ),
        (
            tx(
                MULTISEND,
                U256::ZERO,
                "8d80ff0a",
                Operation::DelegateCall,
                U256::MAX,
            ),
            b256!("73ba5adc17b2b3577b9da3732019f77c25a15601577180ebc1e9ca685b81d5cf"),
        ),
    ];
    for (case, expected) in cases {
        assert_eq!(safe_tx_hash(&case), expected);
    }
}

#[test]
fn safe_tx_hash_covers_every_field() {
    let base = tx(
        RECIPIENT,
        U256::from(1),
        "aa",
        Operation::Call,
        U256::from(3),
    );
    let hash = safe_tx_hash(&base);
    let mut variants = Vec::new();
    variants.push(SafeTx {
        chain_id: 8_453,
        ..base.clone()
    });
    variants.push(SafeTx {
        safe: RECIPIENT,
        ..base.clone()
    });
    variants.push(SafeTx {
        to: SINGLETON,
        ..base.clone()
    });
    variants.push(SafeTx {
        value: U256::from(2),
        ..base.clone()
    });
    variants.push(SafeTx {
        data: vec![0xab],
        ..base.clone()
    });
    variants.push(SafeTx {
        operation: Operation::DelegateCall,
        ..base.clone()
    });
    variants.push(SafeTx {
        nonce: U256::from(4),
        ..base.clone()
    });
    for variant in variants {
        assert_ne!(safe_tx_hash(&variant), hash);
    }
}

fn delay_item(to: Address, value: u64, data: &str, operation: Operation) -> DelayItem {
    DelayItem {
        to,
        value: U256::from(value),
        data: hex::decode(data).unwrap(),
        operation,
    }
}

#[test]
fn delay_item_hash_matches_the_deployed_delay() {
    let one_ether = DelayItem {
        to: RECIPIENT,
        value: U256::from(10).pow(U256::from(18)),
        data: Vec::new(),
        operation: Operation::Call,
    };
    assert_eq!(
        delay_item_hash(&one_ether),
        b256!("655fa8465335dcdd3ebb68407839fb6edc100e6ca9a575861ad454adec11fb37")
    );
    assert_eq!(
        delay_item_hash(&delay_item(RECIPIENT, 5, TRANSFER, Operation::Call)),
        b256!("fbebda7c0bd4992ee712cef2489803c5966b321cd4bc7b02347386c38dc00444")
    );
    assert_eq!(
        delay_item_hash(&delay_item(RECIPIENT, 0, "1234", Operation::DelegateCall)),
        b256!("12adc02a6e2b054684393f5060e3118b24ed98fdf8b1e95670dd38e7239b72b4")
    );
}

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32].into()).unwrap()
}

fn address_of(key: &SigningKey) -> Address {
    let point = key.verifying_key().to_sec1_point(false);
    Address::from_slice(&keccak256(&point.as_bytes()[1..])[12..])
}

fn sign(key: &SigningKey, hash: B256) -> SafeSignature {
    let (signature, recovery) = key.sign_prehash_recoverable(hash.as_slice());
    let mut bytes = [0u8; 65];
    bytes[..64].copy_from_slice(&signature.to_bytes());
    bytes[64] = 27 + recovery.to_byte();
    SafeSignature {
        signer: address_of(key),
        signature: bytes,
    }
}

fn sample() -> SafeTx {
    tx(RECIPIENT, U256::from(1), "", Operation::Call, U256::from(2))
}

#[test]
fn exec_call_sorts_signatures_by_signer() {
    let (a, b) = (key(1), key(2));
    let hash = safe_tx_hash(&sample());
    let owners = [address_of(&a), address_of(&b)];
    let mut sigs = vec![sign(&a, hash), sign(&b, hash)];
    sigs.sort_by_key(|s| std::cmp::Reverse(s.signer));
    let call = safe_exec_call(&sample(), &owners, 2, &sigs).unwrap();
    assert_eq!(call.to, SINGLETON);
    assert_eq!(call.value, U256::ZERO);
    assert_eq!(
        &call.data[..4],
        &keccak256(
            "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)"
        )[..4]
    );
    let mut ordered = [sign(&a, hash), sign(&b, hash)];
    ordered.sort_by_key(|s| s.signer);
    let expected: Vec<u8> = ordered.iter().flat_map(|s| s.signature).collect();
    assert!(call.data.windows(130).any(|w| w == expected.as_slice()));
}

fn refused(error: SignError) -> bool {
    matches!(error, SignError::Refused { .. })
}

#[test]
fn exec_call_rejects_unusable_signature_sets() {
    let (a, b, stranger) = (key(1), key(2), key(3));
    let hash = safe_tx_hash(&sample());
    let owners = [address_of(&a), address_of(&b)];
    // Too few and too many for the threshold.
    assert!(refused(
        safe_exec_call(&sample(), &owners, 2, &[sign(&a, hash)]).unwrap_err()
    ));
    assert!(refused(
        safe_exec_call(&sample(), &owners, 1, &[sign(&a, hash), sign(&b, hash)]).unwrap_err()
    ));
    // The same signer twice.
    assert!(refused(
        safe_exec_call(&sample(), &owners, 2, &[sign(&a, hash), sign(&a, hash)]).unwrap_err()
    ));
    // A signer that is not an owner.
    assert!(refused(
        safe_exec_call(
            &sample(),
            &owners,
            2,
            &[sign(&a, hash), sign(&stranger, hash)]
        )
        .unwrap_err()
    ));
    // A signature over another hash does not recover to the claimed signer.
    let other = safe_tx_hash(&SafeTx {
        nonce: U256::from(9),
        ..sample()
    });
    let mut wrong = sign(&b, other);
    wrong.signer = address_of(&b);
    assert!(refused(
        safe_exec_call(&sample(), &owners, 2, &[sign(&a, hash), wrong]).unwrap_err()
    ));
    // A bad recovery byte.
    let mut bad_v = sign(&b, hash);
    bad_v.signature[64] = 0;
    assert!(refused(
        safe_exec_call(&sample(), &owners, 2, &[sign(&a, hash), bad_v]).unwrap_err()
    ));
    // A threshold of zero would let anyone execute.
    assert!(refused(
        safe_exec_call(&sample(), &owners, 0, &[]).unwrap_err()
    ));
}

#[test]
fn multi_send_packs_calls_as_the_contract_reads_them() {
    let calls = [
        MultiSendCall {
            to: RECIPIENT,
            value: U256::from(5),
            data: vec![1, 2, 3],
        },
        MultiSendCall {
            to: SINGLETON,
            value: U256::ZERO,
            data: Vec::new(),
        },
    ];
    let data = multi_send_calldata(&calls);
    assert_eq!(&data[..4], &keccak256("multiSend(bytes)")[..4]);
    // offset, length, then the packed transactions.
    assert_eq!(U256::from_be_slice(&data[4..36]), U256::from(32));
    let length = usize::try_from(U256::from_be_slice(&data[36..68])).unwrap();
    let packed = &data[68..68 + length];
    let mut expected = Vec::new();
    for call in &calls {
        expected.push(0u8);
        expected.extend_from_slice(call.to.as_slice());
        expected.extend_from_slice(&call.value.to_be_bytes::<32>());
        expected.extend_from_slice(&U256::from(call.data.len()).to_be_bytes::<32>());
        expected.extend_from_slice(&call.data);
    }
    assert_eq!(packed, expected.as_slice());
    assert_eq!(data.len() % 32, 4);
}

proptest! {
    #[test]
    fn hash_is_deterministic_and_injective_in_nonce(
        nonce in any::<u64>(),
        data in proptest::collection::vec(any::<u8>(), 0..200),
    ) {
        let a = SafeTx { data: data.clone(), nonce: U256::from(nonce), ..sample() };
        let b = SafeTx { data, nonce: U256::from(nonce).wrapping_add(U256::ONE), ..sample() };
        prop_assert_eq!(safe_tx_hash(&a), safe_tx_hash(&a));
        prop_assert_ne!(safe_tx_hash(&a), safe_tx_hash(&b));
    }

    #[test]
    fn multi_send_never_panics_and_is_word_aligned(
        parts in proptest::collection::vec(
            (any::<[u8; 20]>(), any::<u64>(), proptest::collection::vec(any::<u8>(), 0..70)),
            0..6,
        ),
    ) {
        let calls: Vec<MultiSendCall> = parts
            .into_iter()
            .map(|(to, value, data)| MultiSendCall { to: Address::from(to), value: U256::from(value), data })
            .collect();
        let data = multi_send_calldata(&calls);
        prop_assert_eq!((data.len() - 4) % 32, 0);
    }
}
