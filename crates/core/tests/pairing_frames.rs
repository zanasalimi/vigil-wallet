#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The text form of frames: what round-trips, and every shape that must be refused.

mod pairing_support;

use alloy_primitives::{Address, U256};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use pairing_support::*;
use vigil_core::pairing::{
    Frame, FrameError, MAX_CALL_DATA, MAX_PART_LEN, MAX_PARTS, PairParams, PairRole, PairSigner,
    VaultMove, frame_decode, frame_decode_at, frame_encode,
};
use vigil_core::vault::{
    Operation, SafeTx, VaultConfig, VaultParams, replace_guardian_request_with, vault_plan,
};

fn address(byte: u8) -> Address {
    Address::from([byte; 20])
}

fn safe_tx(data: Vec<u8>) -> SafeTx {
    SafeTx {
        chain_id: 84_532,
        safe: address(1),
        to: address(2),
        value: U256::from(10u64).pow(U256::from(18u64)),
        data,
        operation: Operation::Call,
        nonce: U256::from(7u8),
    }
}

fn samples() -> Vec<Frame> {
    let key = Key::new(5);
    let pubkey = key.public_key().unwrap();
    let signature = key.sign(&[3; 32]).unwrap();
    vec![
        Frame::PairCommit { commit: [9; 32] },
        Frame::PairGuardian {
            pubkey,
            nonce: [4; 16],
            label: GUARDIAN_LABEL.to_owned(),
            signature,
        },
        Frame::PairReveal {
            pubkey,
            nonce: [5; 16],
            label: MAIN_LABEL.to_owned(),
            owner_name: OWNER_NAME.to_owned(),
            params: PARAMS,
            signature,
        },
        Frame::VaultPlan {
            params: VaultParams {
                chain_id: 84_532,
                owner: address(1),
                guardian: address(2),
                cooldown_secs: 172_800,
                salt: vec![8; 32],
            },
            signature,
        },
        Frame::SafeTxRequest {
            tx: safe_tx(vec![0xab; 100]),
            origin: PairRole::Guardian,
            expires_at: NOW + 300,
            owner_signature: [27; 65],
            signature: [28; 65],
        },
        Frame::Signature {
            safe_tx_hash: [6; 32],
            signer: address(3),
            signature,
        },
        Frame::VaultDescriptor {
            config: VaultConfig {
                chain_id: 84_532,
                safe: address(1),
                delay: address(2),
                canceller: address(3),
                owner: address(4),
                guardian: address(5),
                cooldown_secs: 86_400,
                expiration_secs: 604_800,
            },
        },
        Frame::VaultMove {
            moved: VaultMove {
                chain_id: 84_532,
                safe: address(1),
                delay: address(2),
                canceller: address(3),
                owner: address(4),
                guardian: address(5),
            },
            signature: [27; 65],
        },
    ]
}

/// The text parts around raw payload bytes, split the way the encoder does.
fn part(payload: &[u8]) -> Vec<String> {
    let text = URL_SAFE_NO_PAD.encode(payload);
    let count = text.len().div_ceil(691).max(1);
    text.as_bytes()
        .chunks(text.len().div_ceil(count).max(1))
        .enumerate()
        .map(|(i, chunk)| {
            format!(
                "vgp1:{}/{count}:{}",
                i + 1,
                std::str::from_utf8(chunk).unwrap()
            )
        })
        .collect()
}

fn commit_payload() -> Vec<u8> {
    let mut payload = vec![1, 1];
    payload.extend_from_slice(&[9; 32]);
    payload
}

#[test]
fn every_kind_of_frame_round_trips() {
    for frame in samples() {
        assert_eq!(over_the_wire(&frame), frame, "{frame:?}");
    }
}

#[test]
fn parts_are_numbered_and_fit_a_code() {
    let parts = frame_encode(&Frame::PairCommit { commit: [9; 32] }).unwrap();
    assert_eq!(parts.len(), 1);
    assert!(parts[0].starts_with("vgp1:1/1:"));
    for frame in samples() {
        for part in frame_encode(&frame).unwrap() {
            assert!(part.len() <= MAX_PART_LEN);
        }
    }
}

#[test]
fn the_largest_request_fits_in_four_parts_and_parts_arrive_in_any_order() {
    let frame = Frame::SafeTxRequest {
        tx: safe_tx(vec![0x5a; MAX_CALL_DATA]),
        origin: PairRole::Main,
        expires_at: NOW + 300,
        owner_signature: [27; 65],
        signature: [28; 65],
    };
    let mut parts = frame_encode(&frame).unwrap();
    assert!(parts.len() > 1 && parts.len() <= MAX_PARTS);
    parts.reverse();
    assert_eq!(frame_decode(&parts).unwrap(), frame);
    parts.rotate_left(1);
    assert_eq!(frame_decode(&parts).unwrap(), frame);
}

#[test]
fn a_real_guardian_replacement_travels_in_a_request() {
    let owner = address(1);
    let guardian = address(2);
    let config = vault_plan(&VaultParams {
        chain_id: 84_532,
        owner,
        guardian,
        cooldown_secs: 86_400,
        salt: vec![1; 32],
    })
    .unwrap()
    .config;
    let built = replace_guardian_request_with(
        &config,
        &[guardian, owner],
        &[config.canceller, config.delay],
        address(3),
        U256::from(4u8),
        &[7; 32],
    )
    .unwrap();
    let frame = Frame::SafeTxRequest {
        tx: built.tx,
        origin: PairRole::Main,
        expires_at: NOW + 300,
        owner_signature: [27; 65],
        signature: [28; 65],
    };
    let parts = frame_encode(&frame).unwrap();
    assert!(parts.len() <= MAX_PARTS);
    assert_eq!(frame_decode(&parts).unwrap(), frame);
}

#[test]
fn call_data_over_the_limit_is_refused_both_ways() {
    let frame = Frame::SafeTxRequest {
        tx: safe_tx(vec![0; MAX_CALL_DATA + 1]),
        origin: PairRole::Main,
        expires_at: NOW,
        owner_signature: [27; 65],
        signature: [28; 65],
    };
    assert_eq!(frame_encode(&frame), Err(FrameError::TooLarge));
    // The same fields written by hand, as another build might send them.
    let mut payload = vec![1, 5];
    payload.extend_from_slice(&84_532u64.to_be_bytes());
    payload.extend_from_slice(&[1; 20]);
    payload.extend_from_slice(&[2; 20]);
    payload.extend_from_slice(&[0; 32]);
    payload.push(0);
    payload.extend_from_slice(&[0; 32]);
    payload.extend_from_slice(&u16::try_from(MAX_CALL_DATA + 1).unwrap().to_be_bytes());
    payload.extend_from_slice(&vec![0; MAX_CALL_DATA + 1]);
    payload.push(0);
    payload.extend_from_slice(&NOW.to_be_bytes());
    assert_eq!(frame_decode(&part(&payload)), Err(FrameError::TooLarge));
}

#[test]
fn an_unknown_version_or_kind_is_refused() {
    let mut payload = commit_payload();
    payload[0] = 2;
    assert_eq!(
        frame_decode(&part(&payload)),
        Err(FrameError::UnknownVersion)
    );
    payload[0] = 0;
    assert_eq!(
        frame_decode(&part(&payload)),
        Err(FrameError::UnknownVersion)
    );
    let mut payload = commit_payload();
    payload[1] = 0;
    assert_eq!(frame_decode(&part(&payload)), Err(FrameError::UnknownKind));
    payload[1] = 10;
    assert_eq!(frame_decode(&part(&payload)), Err(FrameError::UnknownKind));
    // The reveal before it carried the owner's name; an old phone's reveal is not read as one.
    payload[1] = 3;
    assert_eq!(frame_decode(&part(&payload)), Err(FrameError::UnknownKind));
}

#[test]
fn bytes_after_the_last_field_are_refused() {
    let mut payload = commit_payload();
    payload.push(0);
    assert_eq!(frame_decode(&part(&payload)), Err(FrameError::TrailingData));
}

#[test]
fn a_frame_cut_short_is_refused_at_every_length() {
    for frame in samples() {
        let parts = frame_encode(&frame).unwrap();
        let text: String = parts
            .iter()
            .map(|p| p.split_once(':').unwrap().1.split_once(':').unwrap().1)
            .collect();
        let payload = URL_SAFE_NO_PAD.decode(text).unwrap();
        for length in 0..payload.len() {
            assert!(
                frame_decode(&part(&payload[..length])).is_err(),
                "{frame:?} cut to {length}"
            );
        }
    }
}

#[test]
fn a_payload_over_the_limit_is_refused() {
    let mut payload = commit_payload();
    payload.resize(2_049, 0);
    assert_eq!(frame_decode(&part(&payload)), Err(FrameError::TooLarge));
}

#[test]
fn part_headers_are_strict() {
    let body = URL_SAFE_NO_PAD.encode(commit_payload());
    for header in [
        "vgp2:1/1:",
        "VGP1:1/1:",
        "vgp1:0/1:",
        "vgp1:2/1:",
        "vgp1:1/5:",
        "vgp1:1/0:",
        "vgp1:01/1:",
        "vgp1:1\\1:",
        "vgp1:1/1",
        "vgp1: 1/1:",
        "vgp1:1/1;",
        "",
    ] {
        let parts = vec![format!("{header}{body}")];
        assert!(frame_decode(&parts).is_err(), "{header:?}");
    }
    assert_eq!(
        frame_decode(&["vgp1:1/1:".to_owned()]),
        Err(FrameError::BadPart)
    );
}

#[test]
fn parts_must_be_complete_unique_and_from_one_frame() {
    let big = Frame::SafeTxRequest {
        tx: safe_tx(vec![1; 1_200]),
        origin: PairRole::Main,
        expires_at: NOW,
        owner_signature: [27; 65],
        signature: [28; 65],
    };
    let parts = frame_encode(&big).unwrap();
    assert!(parts.len() >= 2);
    assert_eq!(frame_decode(&parts[..1]), Err(FrameError::Incomplete));
    let mut repeated = parts.clone();
    repeated[1].clone_from(&parts[0]);
    assert_eq!(frame_decode(&repeated), Err(FrameError::Inconsistent));
    let mut extra = parts.clone();
    extra.push(parts[0].clone());
    assert!(frame_decode(&extra).is_err());
    let other = frame_encode(&Frame::SafeTxRequest {
        tx: safe_tx(vec![2; 1_500]),
        origin: PairRole::Main,
        expires_at: NOW,
        owner_signature: [27; 65],
        signature: [28; 65],
    })
    .unwrap();
    if other.len() != parts.len() {
        let mixed = vec![parts[0].clone(), other[1].clone()];
        assert!(frame_decode(&mixed).is_err());
    }
    let empty: [String; 0] = [];
    assert_eq!(frame_decode(&empty), Err(FrameError::Incomplete));
    let five = vec![parts[0].clone(); 5];
    assert_eq!(frame_decode(&five), Err(FrameError::Incomplete));
}

#[test]
fn only_canonical_unpadded_base64url_is_accepted() {
    let good = frame_encode(&Frame::PairCommit { commit: [9; 32] }).unwrap();
    let body = good[0].strip_prefix("vgp1:1/1:").unwrap();
    for bad in [
        format!("vgp1:1/1:{body}="),
        format!("vgp1:1/1:{}", body.replacen('A', "+", 1)),
        format!("vgp1:1/1:{}", body.replacen('Q', "/", 1)),
        format!("vgp1:1/1:{body}\n"),
        format!("vgp1:1/1:{body} "),
        format!("vgp1:1/1:{body}é"),
    ] {
        assert!(frame_decode(std::slice::from_ref(&bad)).is_err(), "{bad:?}");
    }
    // The last character only carries part of its bits; setting the others is not canonical.
    let mut text = body.to_owned();
    let last = text.pop().unwrap();
    let alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let position = alphabet.find(last).unwrap();
    let twin = alphabet.chars().nth(position ^ 1).unwrap();
    assert!(frame_decode(&[format!("vgp1:1/1:{text}{twin}")]).is_err());
}

#[test]
fn a_part_over_the_length_limit_is_refused() {
    let long = format!("vgp1:1/1:{}", "A".repeat(MAX_PART_LEN));
    assert_eq!(frame_decode(&[long]), Err(FrameError::BadPart));
}

#[test]
fn fields_out_of_range_are_refused() {
    let key = Key::new(5);
    let pubkey = key.public_key().unwrap();
    let signature = key.sign(&[3; 32]).unwrap();
    let guardian = |pubkey: &[u8], label: &[u8], signature: &[u8]| {
        let mut payload = vec![1, 2];
        payload.extend_from_slice(pubkey);
        payload.extend_from_slice(&[4; 16]);
        payload.push(u8::try_from(label.len()).unwrap());
        payload.extend_from_slice(label);
        payload.extend_from_slice(signature);
        payload
    };
    assert!(frame_decode(&part(&guardian(&pubkey, b"Pixel", &signature))).is_ok());
    // Not a compressed point, and not on the curve.
    let mut uncompressed_tag = pubkey;
    uncompressed_tag[0] = 4;
    let mut off_curve = pubkey;
    off_curve[1..].fill(0xff);
    let mut bad_v = signature;
    bad_v[64] = 29;
    for payload in [
        guardian(&uncompressed_tag, b"Pixel", &signature),
        guardian(&off_curve, b"Pixel", &signature),
        guardian(&pubkey, b"Pixel", &bad_v),
        guardian(&pubkey, b"", &signature),
        guardian(&pubkey, &[b'x'; 25], &signature),
        guardian(&pubkey, b" Pixel", &signature),
        guardian(&pubkey, b"Pi\x00xel", &signature),
        guardian(&pubkey, &[0xff, 0xfe], &signature),
        guardian(&pubkey, "ab\u{202e}".as_bytes(), &signature),
    ] {
        assert!(frame_decode(&part(&payload)).is_err(), "{payload:?}");
    }
}

#[test]
fn a_request_with_an_unknown_operation_or_origin_is_refused() {
    let frame = Frame::SafeTxRequest {
        tx: safe_tx(Vec::new()),
        origin: PairRole::Main,
        expires_at: NOW,
        owner_signature: [27; 65],
        signature: [28; 65],
    };
    let text: String = frame_encode(&frame)
        .unwrap()
        .iter()
        .map(|p| p.strip_prefix("vgp1:1/1:").unwrap().to_owned())
        .collect();
    let payload = URL_SAFE_NO_PAD.decode(text).unwrap();
    let operation_at = 2 + 8 + 20 + 20 + 32;
    let origin_at = payload.len() - 65 - 65 - 8 - 1;
    for (at, value) in [(operation_at, 2u8), (origin_at, 2u8)] {
        let mut changed = payload.clone();
        changed[at] = value;
        assert_eq!(
            frame_decode(&part(&changed)),
            Err(FrameError::Malformed),
            "byte {at}"
        );
    }
    let mut unchanged = payload;
    unchanged[operation_at] = 1;
    assert!(frame_decode(&part(&unchanged)).is_ok());
}

#[test]
fn a_vault_plan_needs_a_full_salt() {
    let params = VaultParams {
        chain_id: 84_532,
        owner: address(1),
        guardian: address(2),
        cooldown_secs: 172_800,
        salt: vec![1; 31],
    };
    assert_eq!(
        frame_encode(&Frame::VaultPlan {
            params,
            signature: [0; 65]
        }),
        Err(FrameError::Malformed)
    );
}

#[test]
fn pair_parameters_survive_the_wire_unchanged() {
    let odd = PairParams {
        chain_id: u64::MAX,
        cooldown_secs: u32::MAX,
        expiration_secs: 1,
    };
    let key = Key::new(5);
    let frame = Frame::PairReveal {
        pubkey: key.public_key().unwrap(),
        nonce: [1; 16],
        label: "A".to_owned(),
        owner_name: String::new(),
        params: odd,
        signature: key.sign(&[0; 32]).unwrap(),
    };
    assert_eq!(over_the_wire(&frame), frame);
}

fn request_expiring(expires_at: u64) -> Frame {
    Frame::SafeTxRequest {
        tx: safe_tx(vec![1; 4]),
        origin: PairRole::Main,
        expires_at,
        owner_signature: [27; 65],
        signature: [28; 65],
    }
}

#[test]
fn a_request_is_accepted_only_while_it_has_time_left_and_not_beyond_five_minutes() {
    let accepted = |expires_at: u64| {
        let parts = frame_encode(&request_expiring(expires_at)).unwrap();
        frame_decode_at(&parts, NOW)
    };
    assert!(accepted(NOW + 1).is_ok());
    assert!(accepted(NOW + 300).is_ok());
    assert_eq!(accepted(NOW + 301), Err(FrameError::Expired));
    assert_eq!(accepted(NOW), Err(FrameError::Expired));
    assert_eq!(accepted(NOW - 1), Err(FrameError::Expired));
    assert_eq!(accepted(0), Err(FrameError::Expired));
    assert_eq!(accepted(u64::MAX), Err(FrameError::Expired));
}

#[test]
fn frames_without_an_expiry_do_not_depend_on_the_clock() {
    for frame in samples() {
        if matches!(frame, Frame::SafeTxRequest { .. }) {
            continue;
        }
        let parts = frame_encode(&frame).unwrap();
        assert_eq!(frame_decode_at(&parts, 0).unwrap(), frame);
        assert_eq!(frame_decode_at(&parts, u64::MAX).unwrap(), frame);
    }
}

#[test]
fn a_structurally_bad_frame_stays_bad_whatever_the_clock_says() {
    assert_eq!(frame_decode_at(&["junk"], NOW), Err(FrameError::BadPart));
}
