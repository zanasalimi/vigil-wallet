#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "shared test helpers: each test binary uses a subset and a bad fixture should fail the test"
)]

//! Doubles for the native half of key storage. Both behave like the real hardware step for a
//! fixed per-slot secret, and count and record every call.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use hmac::{Hmac, KeyInit, Mac};
use p256::elliptic_curve::sec1::{FromSec1Point, ToSec1Point};
use p256::{AffinePoint, ProjectivePoint, Scalar, Sec1Point};
use sha2::Sha256;
use vigil_core::derivation::Entropy;
use vigil_core::keys::{
    DEVICE_FLOOR, Hardware, HardwareError, HardwareKind, Provisioned, SlotId, SlotMode, provision,
};
use zeroize::Zeroizing;

pub const PASSWORD: &[u8] = b"plum orbit cascade 48";
pub const SECOND_PASSWORD: &[u8] = b"quiet harbour lantern 7";
pub const TEST_JUNK: &str = "test test test test test test test test test test test junk";
pub const TEST_JUNK_ADDRESS_0: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

pub struct TestHardware {
    kind: HardwareKind,
    pub fail: AtomicBool,
    /// Slot and input length of every call, in order.
    pub log: Mutex<Vec<(SlotId, usize)>>,
}

impl TestHardware {
    pub fn android() -> Self {
        Self::new(HardwareKind::Hmac)
    }

    pub fn ios() -> Self {
        Self::new(HardwareKind::Ecdh)
    }

    fn new(kind: HardwareKind) -> Self {
        Self {
            kind,
            fail: AtomicBool::new(false),
            log: Mutex::new(Vec::new()),
        }
    }

    pub fn calls(&self) -> Vec<(SlotId, usize)> {
        self.log.lock().unwrap().clone()
    }

    pub fn reset(&self) {
        self.log.lock().unwrap().clear();
    }
}

impl Hardware for TestHardware {
    fn kind(&self) -> HardwareKind {
        self.kind
    }

    fn derive(&self, slot: SlotId, input: &[u8]) -> Result<Zeroizing<Vec<u8>>, HardwareError> {
        self.log.lock().unwrap().push((slot, input.len()));
        if self.fail.load(Ordering::SeqCst) {
            return Err(HardwareError::Unavailable);
        }
        let secret = [slot.letter(); 32];
        match self.kind {
            HardwareKind::Hmac => {
                let mut mac = Hmac::<Sha256>::new_from_slice(&secret).unwrap();
                mac.update(input);
                Ok(Zeroizing::new(mac.finalize().into_bytes().to_vec()))
            }
            HardwareKind::Ecdh => {
                assert_eq!(input.len(), 65, "the Enclave gets a SEC1 point");
                let point = Sec1Point::from_bytes(input).unwrap();
                let point =
                    Option::<AffinePoint>::from(AffinePoint::from_sec1_point(&point)).unwrap();
                let scalar = Scalar::from(u64::from(slot.letter()) * 1_000_003);
                let shared = (ProjectivePoint::from(point) * scalar).to_affine();
                Ok(Zeroizing::new(
                    shared.to_sec1_point(false).x().unwrap().to_vec(),
                ))
            }
        }
    }
}

pub fn entropy() -> Entropy {
    Entropy::from_mnemonic(TEST_JUNK).unwrap()
}

/// A P-256 key standing in for a per-slot presence key.
pub struct PresenceDevice {
    key: p256::ecdsa::SigningKey,
}

impl PresenceDevice {
    pub fn new(seed: u8) -> Self {
        Self {
            key: p256::ecdsa::SigningKey::from_slice(&[seed; 32]).unwrap(),
        }
    }

    pub fn public(&self) -> Vec<u8> {
        self.key
            .verifying_key()
            .to_sec1_point(false)
            .as_bytes()
            .to_vec()
    }

    /// DER signature over `"VIGIL-CONFIRM-V1\n" || confirm_digest`, as the platform keystores
    /// produce it.
    pub fn confirm(&self, confirm_digest: &[u8]) -> Vec<u8> {
        use p256::ecdsa::signature::Signer;
        let mut message = b"VIGIL-CONFIRM-V1\n".to_vec();
        message.extend_from_slice(confirm_digest);
        let signature: p256::ecdsa::Signature = self.key.sign(&message);
        signature.to_der().as_bytes().to_vec()
    }
}

pub fn provisioned(hardware: &TestHardware) -> Provisioned {
    provision(
        &entropy(),
        SlotMode::Wallet,
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        hardware,
    )
    .unwrap()
}

impl PresenceDevice {
    /// The same signature with `s` replaced by `n - s`, which is equally valid; platform
    /// keystores do not normalise it.
    pub fn confirm_high_s(&self, confirm_digest: &[u8]) -> Vec<u8> {
        let low = p256::ecdsa::Signature::from_der(&self.confirm(confirm_digest)).unwrap();
        let negated = -*low.s();
        p256::ecdsa::Signature::from_scalars(low.r().to_bytes(), negated.to_bytes())
            .unwrap()
            .to_der()
            .as_bytes()
            .to_vec()
    }
}
