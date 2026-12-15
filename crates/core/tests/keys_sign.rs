#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The signing gate: nothing is signed unless the rebuilt sheet equals the confirmed one and the
//! confirmation verifies.

mod keys_support;

use alloy_primitives::{Address, hex, keccak256};
use alloy_rlp::{Encodable, Header};
use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
use keys_support::*;
use sha2::{Digest, Sha256};
use vigil_core::keys::{
    Confirmation, DEVICE_FLOOR, KeyError, Session, SlotId, SlotMode, provision, unlock,
};
use vigil_core::policy::{SignRequest, Signer, signing_digest};
use vigil_core::signing::{ConfirmGate, SignFailure, SignatureError};
use zeroize::Zeroizing;

/// Stands in for the policy layer: the confirmation digest covers the request and the signer.
struct Gate {
    deny: bool,
    salt: u8,
}

impl ConfirmGate for Gate {
    type Denied = &'static str;

    fn confirm_digest(
        &self,
        request: &SignRequest,
        signer: Address,
    ) -> Result<[u8; 32], &'static str> {
        if self.deny {
            return Err("blocked");
        }
        let mut hasher = Sha256::new();
        hasher.update(signing_digest(request));
        hasher.update(signer.as_slice());
        hasher.update([self.salt]);
        Ok(hasher.finalize().into())
    }
}

const GATE: Gate = Gate {
    deny: false,
    salt: 0,
};

fn confirm_for(request: &SignRequest, signer: Address, gate: &Gate) -> [u8; 32] {
    gate.confirm_digest(request, signer).unwrap()
}

struct Fixture {
    hardware: TestHardware,
    session: Session,
    device: PresenceDevice,
}

fn fixture() -> Fixture {
    let hardware = TestHardware::android();
    let device = PresenceDevice::new(1);
    let other = PresenceDevice::new(2);
    let provisioned = provision(
        &entropy(),
        SlotMode::Wallet,
        PASSWORD,
        &DEVICE_FLOOR,
        Some(&device.public()),
        Some(&other.public()),
        &hardware,
    )
    .unwrap();
    let session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    Fixture {
        hardware,
        session,
        device,
    }
}

fn eip1559(chain_id: u64, nonce: u64) -> Vec<u8> {
    let mut fields = Vec::new();
    chain_id.encode(&mut fields);
    nonce.encode(&mut fields);
    1_000_000_000u64.encode(&mut fields);
    30_000_000_000u64.encode(&mut fields);
    21_000u64.encode(&mut fields);
    fields.extend_from_slice(&hex!("94d8da6bf26964af9d7eed9e03e53415d37aa96045"));
    10u64.pow(16).encode(&mut fields);
    fields.push(0x80);
    fields.push(0xc0);
    let mut out = vec![0x02];
    Header {
        list: true,
        payload_length: fields.len(),
    }
    .encode(&mut out);
    out.extend_from_slice(&fields);
    out
}

fn recover(hash: [u8; 32], r: &[u8], s: &[u8], odd: bool) -> Address {
    let mut padded = [[0u8; 32]; 2];
    for (target, source) in padded.iter_mut().zip([r, s]) {
        target[32 - source.len()..].copy_from_slice(source);
    }
    let signature = Signature::from_scalars(padded[0], padded[1]).unwrap();
    let key = VerifyingKey::recover_from_prehash(
        &hash,
        &signature,
        RecoveryId::from_byte(u8::from(odd)).unwrap(),
    )
    .unwrap();
    Address::from_word(keccak256(&key.to_sec1_point(false).as_bytes()[1..]))
}

fn signer0(session: &Session) -> Address {
    session.address(0).unwrap().parse().unwrap()
}

#[test]
fn a_password_confirmed_transaction_is_signed_by_the_derived_key() {
    let f = fixture();
    let tx = eip1559(1, 3);
    let request = SignRequest::Transaction {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        tx: tx.clone(),
    };
    let confirmed = confirm_for(&request, signer0(&f.session), &GATE);
    let signed = f
        .session
        .sign(
            &request,
            &GATE,
            &confirmed,
            &Confirmation::Password {
                password: Zeroizing::new(PASSWORD.to_vec()),
            },
            &f.hardware,
        )
        .unwrap();
    assert_eq!(signed[0], 0x02);
    let mut body = &signed[1..];
    let header = Header::decode(&mut body).unwrap();
    assert!(header.list && header.payload_length == body.len());
    // Decode the three trailing items: parity, r, s.
    let mut items = Vec::new();
    while !body.is_empty() {
        let h = Header::decode(&mut body).unwrap();
        items.push((h.list, &body[..h.payload_length]));
        body = &body[h.payload_length..];
    }
    assert_eq!(items.len(), 12);
    let parity = items[9].1 == [1];
    let recovered = recover(keccak256(&tx).0, items[10].1, items[11].1, parity);
    assert_eq!(recovered, signer0(&f.session));
}

#[test]
fn a_presence_confirmed_personal_message_is_signed_by_an_imported_key() {
    let mut f = fixture();
    let imported = f
        .session
        .import_key(&hex!(
            "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318"
        ))
        .unwrap();
    assert_eq!(
        imported.key.address,
        "0x2c7536E3605D9C16a7a3D7b1898e529396a65c23"
    );
    let request = SignRequest::PersonalMessage {
        signer: Signer::Imported {
            slot: imported.key.slot,
        },
        chain_id: 1,
        message: b"Some data".to_vec(),
    };
    let signer: Address = imported.key.address.parse().unwrap();
    let confirmed = confirm_for(&request, signer, &GATE);
    f.hardware.reset();
    let signature = f
        .session
        .sign(
            &request,
            &GATE,
            &confirmed,
            &Confirmation::Presence {
                signature: f.device.confirm(&confirmed),
            },
            &f.hardware,
        )
        .unwrap();
    assert_eq!(
        signature,
        hex!(
            "b91467e570a6466aa9e9876cbcd013baba02900b8979d43fe208a4a4f339f5fd6007e74cd82e037b800186422fc2da167c747ef045e5d18a5f5d4300f8e1a0291c"
        )
    );
    assert!(
        f.hardware.calls().is_empty(),
        "presence needs no password derivation"
    );
}

#[test]
fn a_high_s_presence_signature_is_accepted() {
    let f = fixture();
    let request = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        message: b"hello".to_vec(),
    };
    let confirmed = confirm_for(&request, signer0(&f.session), &GATE);
    let signature = f.device.confirm_high_s(&confirmed);
    assert_ne!(signature, f.device.confirm(&confirmed));
    assert!(
        f.session
            .sign(
                &request,
                &GATE,
                &confirmed,
                &Confirmation::Presence { signature },
                &f.hardware
            )
            .is_ok()
    );
}

#[test]
fn a_changed_sheet_needs_a_new_confirmation() {
    let f = fixture();
    let tx = eip1559(1, 3);
    let confirmed_for = SignRequest::Transaction {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        tx: tx.clone(),
    };
    let confirmed = confirm_for(&confirmed_for, signer0(&f.session), &GATE);
    let password = Confirmation::Password {
        password: Zeroizing::new(PASSWORD.to_vec()),
    };

    // A different transaction, a different chain, a different signer and a context change
    // (here: the gate's salt) all change the rebuilt digest.
    let other_tx = eip1559(1, 4);
    let cases = [
        (
            SignRequest::Transaction {
                signer: Signer::Derived { index: 0 },
                chain_id: 1,
                tx: other_tx.clone(),
            },
            GATE,
        ),
        (
            SignRequest::Transaction {
                signer: Signer::Derived { index: 1 },
                chain_id: 1,
                tx: tx.clone(),
            },
            GATE,
        ),
        (
            SignRequest::Transaction {
                signer: Signer::Derived { index: 0 },
                chain_id: 1,
                tx: tx.clone(),
            },
            Gate {
                deny: false,
                salt: 1,
            },
        ),
    ];
    for (request, gate) in &cases {
        assert_eq!(
            f.session
                .sign(request, gate, &confirmed, &password, &f.hardware),
            Err(SignFailure::ConfirmationInvalid)
        );
    }
    for wrong in [
        &confirmed[..31],
        &[][..],
        &[0u8; 32][..],
        &[confirmed.as_slice(), &[0]].concat()[..],
    ] {
        assert_eq!(
            f.session
                .sign(&confirmed_for, &GATE, wrong, &password, &f.hardware),
            Err(SignFailure::ConfirmationInvalid)
        );
    }
}

#[test]
fn bad_confirmations_do_not_sign() {
    let f = fixture();
    let request = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        message: b"hello".to_vec(),
    };
    let confirmed = confirm_for(&request, signer0(&f.session), &GATE);
    let attempt = |confirmation: Confirmation| {
        f.session
            .sign(&request, &GATE, &confirmed, &confirmation, &f.hardware)
    };

    assert_eq!(
        attempt(Confirmation::Password {
            password: Zeroizing::new(b"000000".to_vec())
        }),
        Err(SignFailure::ConfirmationInvalid)
    );
    // Signed over another digest, by another key, garbage, truncated or empty.
    assert_eq!(
        attempt(Confirmation::Presence {
            signature: f.device.confirm(&[0u8; 32])
        }),
        Err(SignFailure::ConfirmationInvalid)
    );
    assert_eq!(
        attempt(Confirmation::Presence {
            signature: PresenceDevice::new(2).confirm(&confirmed)
        }),
        Err(SignFailure::ConfirmationInvalid)
    );
    assert_eq!(
        attempt(Confirmation::Presence {
            signature: vec![0x30, 0x00]
        }),
        Err(SignFailure::ConfirmationInvalid)
    );
    assert_eq!(
        attempt(Confirmation::Presence { signature: vec![] }),
        Err(SignFailure::ConfirmationInvalid)
    );
    let mut truncated = f.device.confirm(&confirmed);
    truncated.pop();
    assert_eq!(
        attempt(Confirmation::Presence {
            signature: truncated
        }),
        Err(SignFailure::ConfirmationInvalid)
    );
}

#[test]
fn a_slot_without_a_presence_key_accepts_only_the_password() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let request = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        message: b"hello".to_vec(),
    };
    let confirmed = confirm_for(&request, signer0(&session), &GATE);
    let device = PresenceDevice::new(1);
    assert_eq!(
        session.sign(
            &request,
            &GATE,
            &confirmed,
            &Confirmation::Presence {
                signature: device.confirm(&confirmed)
            },
            &hardware
        ),
        Err(SignFailure::ConfirmationInvalid)
    );
    assert!(
        session
            .sign(
                &request,
                &GATE,
                &confirmed,
                &Confirmation::Password {
                    password: Zeroizing::new(PASSWORD.to_vec())
                },
                &hardware
            )
            .is_ok()
    );
}

#[test]
fn a_denied_request_never_reaches_the_confirmation() {
    let f = fixture();
    let request = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        message: b"hello".to_vec(),
    };
    let confirmed = confirm_for(&request, signer0(&f.session), &GATE);
    f.hardware.reset();
    let password = Confirmation::Password {
        password: Zeroizing::new(PASSWORD.to_vec()),
    };
    assert_eq!(
        f.session.sign(
            &request,
            &Gate {
                deny: true,
                salt: 0
            },
            &confirmed,
            &password,
            &f.hardware
        ),
        Err(SignFailure::Denied("blocked"))
    );
    assert!(
        f.hardware.calls().is_empty(),
        "no password attempt is spent on a request that cannot be signed"
    );
}

#[test]
fn a_password_confirmation_costs_one_derivation_for_this_slot() {
    let f = fixture();
    let request = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        message: b"hello".to_vec(),
    };
    let confirmed = confirm_for(&request, signer0(&f.session), &GATE);
    f.hardware.reset();
    f.session
        .sign(
            &request,
            &GATE,
            &confirmed,
            &Confirmation::Password {
                password: Zeroizing::new(PASSWORD.to_vec()),
            },
            &f.hardware,
        )
        .unwrap();
    assert_eq!(f.hardware.calls(), vec![(SlotId::A, 32)]);
}

/// The key and message of the EIP-712 specification's `Mail` example, whose signature is
/// published.
fn mail_json() -> Vec<u8> {
    serde_json::json!({
        "types": {
            "EIP712Domain": [
                {"name": "name", "type": "string"},
                {"name": "version", "type": "string"},
                {"name": "chainId", "type": "uint256"},
                {"name": "verifyingContract", "type": "address"}
            ],
            "Person": [
                {"name": "name", "type": "string"},
                {"name": "wallet", "type": "address"}
            ],
            "Mail": [
                {"name": "from", "type": "Person"},
                {"name": "to", "type": "Person"},
                {"name": "contents", "type": "string"}
            ]
        },
        "primaryType": "Mail",
        "domain": {
            "name": "Ether Mail",
            "version": "1",
            "chainId": 1,
            "verifyingContract": "0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC"
        },
        "message": {
            "from": {"name": "Cow", "wallet": "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826"},
            "to": {"name": "Bob", "wallet": "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB"},
            "contents": "Hello, Bob!"
        }
    })
    .to_string()
    .into_bytes()
}

#[test]
fn a_confirmed_typed_data_request_is_signed_over_its_eip712_digest() {
    let mut f = fixture();
    let imported = f.session.import_key(&keccak256("cow").0).unwrap();
    assert_eq!(
        imported.key.address,
        "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826"
    );
    let request = SignRequest::TypedData {
        signer: Signer::Imported {
            slot: imported.key.slot,
        },
        chain_id: 1,
        json: mail_json(),
    };
    let signer: Address = imported.key.address.parse().unwrap();
    let confirmed = confirm_for(&request, signer, &GATE);
    f.hardware.reset();
    let signature = f
        .session
        .sign(
            &request,
            &GATE,
            &confirmed,
            &Confirmation::Presence {
                signature: f.device.confirm(&confirmed),
            },
            &f.hardware,
        )
        .unwrap();
    assert_eq!(
        signature,
        hex!(
            "4355c47d63924e8a72e509b65029052eb6c299d53a04e167c5775fd466751c9d07299936d304c153f6443dfa05f40ff007d72911b6f72307f996231605b915621c"
        )
    );
    let digest = hex!("be609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2");
    assert_eq!(
        recover(
            digest,
            &signature[..32],
            &signature[32..64],
            signature[64] == 28
        ),
        signer
    );
}

#[test]
fn typed_data_the_core_cannot_hash_is_not_signed_even_when_the_gate_allows_it() {
    let f = fixture();
    let password = Confirmation::Password {
        password: Zeroizing::new(PASSWORD.to_vec()),
    };
    let wrong_chain = SignRequest::TypedData {
        signer: Signer::Derived { index: 0 },
        chain_id: 137,
        json: mail_json(),
    };
    let confirmed = confirm_for(&wrong_chain, signer0(&f.session), &GATE);
    assert_eq!(
        f.session
            .sign(&wrong_chain, &GATE, &confirmed, &password, &f.hardware),
        Err(SignFailure::TypedDataUnreadable)
    );
}

#[test]
fn unknown_signers_are_not_signable() {
    let f = fixture();
    let password = Confirmation::Password {
        password: Zeroizing::new(PASSWORD.to_vec()),
    };
    let message = |signer| SignRequest::PersonalMessage {
        signer,
        chain_id: 1,
        message: b"hello".to_vec(),
    };
    for signer in [
        Signer::Imported { slot: 0 },
        Signer::Imported { slot: 8 },
        Signer::Derived { index: 1 << 31 },
    ] {
        assert_eq!(
            f.session
                .sign(&message(signer), &GATE, &[0; 32], &password, &f.hardware),
            Err(SignFailure::Key(KeyError::IndexOutOfRange))
        );
    }
}

#[test]
fn a_transaction_for_a_different_chain_than_requested_is_not_signed() {
    let f = fixture();
    let tx = eip1559(1, 3);
    let request = SignRequest::Transaction {
        signer: Signer::Derived { index: 0 },
        chain_id: 137,
        tx: tx.clone(),
    };
    let confirmed = confirm_for(&request, signer0(&f.session), &GATE);
    assert_eq!(
        f.session.sign(
            &request,
            &GATE,
            &confirmed,
            &Confirmation::Password {
                password: Zeroizing::new(PASSWORD.to_vec())
            },
            &f.hardware
        ),
        Err(SignFailure::Signature(SignatureError::ChainMismatch))
    );
}

#[test]
fn the_request_digest_follows_the_documented_layout() {
    let request = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        message: b"hello".to_vec(),
    };
    assert_eq!(
        signing_digest(&request),
        hex!("9b4fef296b2afb795d8ccf80d7e10535a793f89d1b120150b37518b977290918")
    );
}

#[test]
fn a_signer_has_one_address_that_the_policy_names() {
    let f = fixture();
    assert_eq!(
        f.session
            .signer_address(Signer::Derived { index: 0 })
            .unwrap(),
        signer0(&f.session)
    );
    assert_eq!(
        f.session.signer_address(Signer::Imported { slot: 0 }),
        Err(KeyError::IndexOutOfRange)
    );
}
