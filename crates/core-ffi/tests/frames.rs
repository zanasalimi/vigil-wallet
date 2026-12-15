#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The frame functions that JavaScript may call: no key, no session, no clock.

use vigil_core_ffi::{
    Frame, FrameError, PairParams, PairRole, SafeOperation, SafeTx, VaultConfig, VaultMove,
    frame_decode, frame_encode,
};

const NOW: u64 = 1_800_000_000;
const SAFE: &str = "0x1111111111111111111111111111111111111111";
const OTHER: &str = "0x2222222222222222222222222222222222222222";

fn request(data: Vec<u8>) -> Frame {
    Frame::SafeTxRequest {
        tx: SafeTx {
            chain_id: 84_532,
            safe: SAFE.to_owned(),
            to: OTHER.to_owned(),
            value: "1000000000000000000".to_owned(),
            data,
            operation: SafeOperation::Call,
            nonce: "7".to_owned(),
        },
        origin: PairRole::Main,
        expires_at: 1_800_000_300,
        owner_signature: vec![27; 65],
        signature: vec![28; 65],
    }
}

#[test]
fn a_request_survives_encoding_and_decoding() {
    let frame = request(vec![0xab; 1_784]);
    let parts = frame_encode(frame.clone()).unwrap();
    assert!((2..=4).contains(&parts.len()));
    assert!(parts.iter().all(|part| part.len() <= 700));
    let mut reversed = parts;
    reversed.reverse();
    assert_eq!(frame_decode(reversed, NOW).unwrap(), frame);
}

#[test]
fn a_commit_and_a_descriptor_round_trip() {
    for frame in [
        Frame::PairCommit {
            commit: vec![5; 32],
        },
        Frame::VaultDescriptor {
            config: VaultConfig {
                chain_id: 84_532,
                safe: SAFE.to_owned(),
                delay: OTHER.to_owned(),
                canceller: "0x3333333333333333333333333333333333333333".to_owned(),
                owner: "0x4444444444444444444444444444444444444444".to_owned(),
                guardian: "0x5555555555555555555555555555555555555555".to_owned(),
                cooldown_secs: 86_400,
                expiration_secs: 604_800,
            },
        },
        Frame::VaultMove {
            moved: VaultMove {
                chain_id: 84_532,
                safe: SAFE.to_owned(),
                delay: OTHER.to_owned(),
                canceller: "0x3333333333333333333333333333333333333333".to_owned(),
                owner: "0x4444444444444444444444444444444444444444".to_owned(),
                guardian: "0x5555555555555555555555555555555555555555".to_owned(),
            },
            signature: vec![27; 65],
        },
    ] {
        assert_eq!(
            frame_decode(frame_encode(frame.clone()).unwrap(), NOW).unwrap(),
            frame
        );
    }
}

#[test]
fn fields_of_the_wrong_size_or_form_are_malformed() {
    assert_eq!(
        frame_encode(Frame::PairCommit {
            commit: vec![5; 31]
        })
        .err(),
        Some(FrameError::Malformed)
    );
    assert_eq!(
        frame_encode(Frame::Signature {
            safe_tx_hash: vec![0; 32],
            signer: "not an address".to_owned(),
            signature: vec![27; 65],
        })
        .err(),
        Some(FrameError::Malformed)
    );
    assert_eq!(
        frame_encode(Frame::PairReveal {
            pubkey: [vec![2], vec![0xff; 32]].concat(),
            nonce: vec![0; 16],
            label: "Phone".to_owned(),
            owner_name: String::new(),
            params: PairParams {
                chain_id: 1,
                cooldown_secs: 1,
                expiration_secs: 1,
            },
            signature: vec![27; 65],
        })
        .err(),
        Some(FrameError::Malformed),
        "a key off the curve"
    );
}

#[test]
fn too_much_call_data_does_not_encode() {
    assert_eq!(
        frame_encode(request(vec![0; 1_785])).err(),
        Some(FrameError::TooLarge)
    );
}

#[test]
fn garbage_is_an_error_not_a_panic() {
    for parts in [
        vec![],
        vec![String::new()],
        vec!["vgp1:1/1:".to_owned()],
        vec!["vgp9:1/1:AAAA".to_owned()],
        vec!["vgp1:1/1:AQE".to_owned()],
        vec!["vgp1:1/2:AAAA".to_owned()],
    ] {
        assert!(frame_decode(parts, NOW).is_err());
    }
}

#[test]
fn a_stale_or_overlong_request_is_expired() {
    let parts = frame_encode(request(vec![1; 4])).unwrap();
    // The request expires at NOW + 300.
    assert!(frame_decode(parts.clone(), NOW).is_ok());
    assert_eq!(
        frame_decode(parts.clone(), NOW + 300).err(),
        Some(FrameError::Expired)
    );
    assert_eq!(
        frame_decode(parts, NOW - 1).err(),
        Some(FrameError::Expired),
        "more than five minutes of life is not believed"
    );
}
