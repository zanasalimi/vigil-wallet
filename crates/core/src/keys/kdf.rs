//! The password-to-key chain of the slots and the backup file's section keys.
//!
//! ```text
//! a   = Argon2id(password, salt)
//! hw  = hardware step over a (HMAC on Android, ECDH over a hashed-to-curve point on iOS)
//! KEK = HKDF-SHA256(ikm = a || hw, salt = salt, info = "vigil-slot-kek-v1" || slot letter)
//! ```

use std::time::{Duration, Instant};

use argon2::{Algorithm, Argon2, Block, Params, Version};
use hkdf::Hkdf;
use p256::hash2curve::{ExpandMsgXmd, hash_from_bytes};
use p256::{NistP256, elliptic_curve::sec1::ToSec1Point};
use sha2::Sha256;
use subtle::ConstantTimeEq;
use zeroize::{Zeroize, Zeroizing};

use super::{Hardware, HardwareKind, KeyError, SlotId};

const KEK_INFO: &[u8] = b"vigil-slot-kek-v1";
const HASH_TO_CURVE_DST: &[u8] = b"VIGIL-KEK-V1";

const MAX_MEMORY_KIB: u32 = 1024 * 1024;
const MAX_ITERATIONS: u32 = 10;
const MAX_PARALLELISM: u8 = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KdfParams {
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u8,
}

/// Lowest parameters a device slot may use.
pub const DEVICE_FLOOR: KdfParams = KdfParams {
    memory_kib: 65_536,
    iterations: 3,
    parallelism: 1,
};

/// Lowest parameters a backup file may use.
pub const BACKUP_FLOOR: KdfParams = KdfParams {
    memory_kib: 131_072,
    iterations: 4,
    parallelism: 1,
};

impl KdfParams {
    /// Both bounds are inclusive: the floor protects against weakened parameters, the ceiling
    /// against a corrupted header that asks for gigabytes.
    pub fn is_within(&self, floor: &Self) -> bool {
        (floor.memory_kib..=MAX_MEMORY_KIB).contains(&self.memory_kib)
            && (floor.iterations..=MAX_ITERATIONS).contains(&self.iterations)
            && (floor.parallelism..=MAX_PARALLELISM).contains(&self.parallelism)
    }
}

/// A slot key. Never `Debug` or `Clone`.
pub struct Kek(Zeroizing<[u8; 32]>);

impl Kek {
    pub(crate) fn from_bytes(bytes: [u8; 32]) -> Self {
        Self(Zeroizing::new(bytes))
    }

    pub(crate) fn random() -> Result<Self, KeyError> {
        let mut bytes = [0u8; 32];
        super::fill_random(&mut bytes)?;
        Ok(Self::from_bytes(bytes))
    }

    pub(crate) fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }

    pub(crate) fn matches(&self, other: &Self) -> bool {
        self.0.ct_eq(&*other.0).into()
    }
}

/// Argon2id with a 32-byte output. Memory is allocated fallibly so a device that cannot
/// provide it reports `InsufficientMemory` instead of aborting the process.
pub(crate) fn argon2id(
    password: &[u8],
    salt: &[u8],
    params: &KdfParams,
) -> Result<Zeroizing<[u8; 32]>, KeyError> {
    let argon_params = Params::new(
        params.memory_kib,
        params.iterations,
        u32::from(params.parallelism),
        Some(32),
    )
    .map_err(|_| KeyError::InvalidParams)?;
    let blocks = argon_params.block_count();
    let mut memory: Vec<Block> = Vec::new();
    memory
        .try_reserve_exact(blocks)
        .map_err(|_| KeyError::InsufficientMemory)?;
    memory.resize(blocks, Block::new());
    let mut out = Zeroizing::new([0u8; 32]);
    let result = Argon2::new(Algorithm::Argon2id, Version::V0x13, argon_params)
        .hash_password_into_with_memory(password, salt, &mut *out, memory.as_mut_slice());
    // The blocks hold password-dependent state.
    memory.iter_mut().for_each(Zeroize::zeroize);
    result.map_err(|_| KeyError::Internal)?;
    Ok(out)
}

/// The 65-byte SEC1 point the iOS Secure Enclave runs ECDH against. It is derived by hashing
/// to the curve, so nobody knows its discrete logarithm and the Enclave's output cannot be
/// reproduced from its public key.
pub(crate) fn hash_to_curve_point(input: &[u8; 32]) -> Result<Vec<u8>, KeyError> {
    let point = hash_from_bytes::<NistP256, ExpandMsgXmd<Sha256>>(
        &[input.as_slice()],
        &[HASH_TO_CURVE_DST],
    )
    .map_err(|_| KeyError::Internal)?;
    Ok(point.to_sec1_point(false).as_bytes().to_vec())
}

/// Runs the hardware step on the Argon2id output `a`.
pub(crate) fn hardware_step(
    hardware: &dyn Hardware,
    slot: SlotId,
    a: &[u8; 32],
) -> Result<Zeroizing<[u8; 32]>, KeyError> {
    let output = match hardware.kind() {
        HardwareKind::Hmac => hardware.derive(slot, a)?,
        HardwareKind::Ecdh => hardware.derive(slot, &hash_to_curve_point(a)?)?,
    };
    let bytes: [u8; 32] = output
        .as_slice()
        .try_into()
        .map_err(|_| KeyError::Hardware)?;
    Ok(Zeroizing::new(bytes))
}

pub(crate) fn combine(
    a: &[u8; 32],
    hardware_output: &[u8; 32],
    salt: &[u8; 16],
    slot: SlotId,
) -> Result<Kek, KeyError> {
    let mut ikm = Zeroizing::new([0u8; 64]);
    let (first, second) = ikm.split_at_mut(32);
    first.copy_from_slice(a);
    second.copy_from_slice(hardware_output);
    let mut info = KEK_INFO.to_vec();
    info.push(slot.letter());
    let mut kek = [0u8; 32];
    Hkdf::<Sha256>::new(Some(salt), &*ikm)
        .expand(&info, &mut kek)
        .map_err(|_| KeyError::Internal)?;
    Ok(Kek::from_bytes(kek))
}

/// Password to slot key: the whole chain.
pub(crate) fn derive_kek(
    pin: &[u8],
    salt: &[u8; 16],
    params: &KdfParams,
    slot: SlotId,
    hardware: &dyn Hardware,
) -> Result<Kek, KeyError> {
    let a = argon2id(pin, salt, params)?;
    finish_kek(&a, salt, slot, hardware)
}

/// The steps after Argon2id, split out so `unlock` can run the two Argon2id passes
/// concurrently and the hardware steps afterwards on the calling thread.
pub(crate) fn finish_kek(
    a: &[u8; 32],
    salt: &[u8; 16],
    slot: SlotId,
    hardware: &dyn Hardware,
) -> Result<Kek, KeyError> {
    let hw = hardware_step(hardware, slot, a)?;
    combine(a, &hw, salt, slot)
}

/// Smallest parameters at or above `floor` for which `measure` reports at least `target`.
/// The ladder raises iterations first, then doubles memory, so every step costs more than the
/// last. `measure` is injected so tests need no clock.
pub(crate) fn calibrate(
    floor: &KdfParams,
    target: Duration,
    mut measure: impl FnMut(&KdfParams) -> Result<Duration, KeyError>,
) -> Result<KdfParams, KeyError> {
    let mut memory_kib = floor.memory_kib;
    loop {
        for iterations in floor.iterations..=MAX_ITERATIONS {
            let candidate = KdfParams {
                memory_kib,
                iterations,
                parallelism: floor.parallelism,
            };
            if measure(&candidate)? >= target {
                return Ok(candidate);
            }
        }
        match memory_kib.checked_mul(2) {
            Some(next) if next <= MAX_MEMORY_KIB => memory_kib = next,
            _ => return Err(KeyError::InsufficientMemory),
        }
    }
}

fn time_argon2id(params: &KdfParams) -> Result<Duration, KeyError> {
    let start = Instant::now();
    argon2id(b"calibration", &[0u8; 16], params)?;
    Ok(start.elapsed())
}

/// Smallest device parameters that take at least 500 ms on this device.
pub fn calibrate_kdf() -> Result<KdfParams, KeyError> {
    calibrate(&DEVICE_FLOOR, Duration::from_millis(500), time_argon2id)
}

/// Smallest backup parameters that take at least 2 s on this device.
pub fn calibrate_backup_kdf() -> Result<KdfParams, KeyError> {
    calibrate(&BACKUP_FLOOR, Duration::from_secs(2), time_argon2id)
}

pub(crate) type Output = Result<Zeroizing<[u8; 32]>, KeyError>;

/// One Argon2id input: password, salt and parameters.
pub(crate) type Job<'a> = (&'a [u8], &'a [u8], KdfParams);

/// Runs two Argon2id passes on two threads, so the time is that of the slower one and does not
/// depend on which of the two a caller cares about.
pub(crate) fn argon2id_both(first: Job<'_>, second: Job<'_>) -> (Output, Output) {
    std::thread::scope(|scope| {
        let first = scope.spawn(|| argon2id(first.0, first.1, &first.2));
        let second = scope.spawn(|| argon2id(second.0, second.1, &second.2));
        (
            first.join().unwrap_or(Err(KeyError::Internal)),
            second.join().unwrap_or(Err(KeyError::Internal)),
        )
    })
}

#[cfg(test)]
mod tests {
    use alloy_primitives::hex;
    use hmac::{KeyInit, Mac};
    use p256::elliptic_curve::sec1::FromSec1Point;
    use p256::{ProjectivePoint, Scalar};

    use super::*;
    use crate::keys::{HardwareError, SlotId};

    const SALT: [u8; 16] = [1; 16];
    const PARAMS: KdfParams = DEVICE_FLOOR;

    /// Android's Keystore step: HMAC-SHA256 under a per-slot key.
    struct HmacHardware;

    impl Hardware for HmacHardware {
        fn kind(&self) -> HardwareKind {
            HardwareKind::Hmac
        }

        fn derive(
            &self,
            _: SlotId,
            input: &[u8],
        ) -> Result<Zeroizing<Vec<u8>>, super::super::HardwareError> {
            let mut mac = hmac::Hmac::<Sha256>::new_from_slice(&[0x42; 32]).unwrap();
            mac.update(input);
            Ok(Zeroizing::new(mac.finalize().into_bytes().to_vec()))
        }
    }

    /// iOS's Enclave step: the x coordinate of the input point times a fixed secret scalar.
    struct EcdhHardware;

    impl Hardware for EcdhHardware {
        fn kind(&self) -> HardwareKind {
            HardwareKind::Ecdh
        }

        fn derive(&self, _: SlotId, input: &[u8]) -> Result<Zeroizing<Vec<u8>>, HardwareError> {
            assert_eq!(input.len(), 65);
            assert_eq!(input.first(), Some(&0x04));
            let point = p256::Sec1Point::from_bytes(input).unwrap();
            let point =
                Option::<p256::AffinePoint>::from(p256::AffinePoint::from_sec1_point(&point))
                    .unwrap();
            let secret = Scalar::from(0x1234_5678u64);
            let shared = (ProjectivePoint::from(point) * secret).to_affine();
            let encoded = shared.to_sec1_point(false);
            Ok(Zeroizing::new(encoded.x().unwrap().to_vec()))
        }
    }

    // Argon2id, HMAC and HKDF run in Node's crypto for the expected values below, from the
    // formula in the key storage decision, so these do not depend on this crate's own wiring.
    #[test]
    fn android_kek_known_answer() {
        let kek = derive_kek(b"123456", &SALT, &PARAMS, SlotId::A, &HmacHardware).unwrap();
        assert_eq!(
            kek.as_bytes(),
            &hex!("5af663477a017ed7e2f8fdfa404d300f7e32ff9f287c9d27963bec93231a4acf")
        );
        let kek_b = derive_kek(b"123456", &SALT, &PARAMS, SlotId::B, &HmacHardware).unwrap();
        assert_eq!(
            kek_b.as_bytes(),
            &hex!("3229ff6e9053cabaac778f9fbc8940d0d4cc2f9ad56ebc8b681881357506bcae")
        );
    }

    #[test]
    fn argon2id_output_is_the_known_answer() {
        let a = argon2id(b"123456", &SALT, &PARAMS).unwrap();
        assert_eq!(
            *a,
            hex!("1822cb884dceff20022da54be99d908b628cc814db5a56dca871d0b01280f1c3")
        );
    }

    #[test]
    fn hash_to_curve_matches_rfc_9380_vectors() {
        // RFC 9380 appendix J.1.1, P256_XMD:SHA-256_SSWU_RO_.
        let dst = b"QUUX-V01-CS02-with-P256_XMD:SHA-256_SSWU_RO_";
        for (msg, x, y) in [
            (
                &b""[..],
                hex!("2c15230b26dbc6fc9a37051158c95b79656e17a1a920b11394ca91c44247d3e4"),
                hex!("8a7a74985cc5c776cdfe4b1f19884970453912e9d31528c060be9ab5c43e8415"),
            ),
            (
                b"abc",
                hex!("0bb8b87485551aa43ed54f009230450b492fead5f1cc91658775dac4a3388a0f"),
                hex!("5c41b3d0731a27a7b14bc0bf0ccded2d8751f83493404c84a88e71ffd424212e"),
            ),
        ] {
            let point = hash_from_bytes::<NistP256, ExpandMsgXmd<Sha256>>(&[msg], &[dst]).unwrap();
            let encoded = point.to_sec1_point(false);
            assert_eq!(encoded.x().unwrap().as_slice(), x);
            assert_eq!(encoded.y().unwrap().as_slice(), y);
        }
    }

    #[test]
    fn ios_path_hashes_to_a_curve_point_and_feeds_the_enclave_output_into_the_kek() {
        let a = argon2id(b"123456", &SALT, &PARAMS).unwrap();
        let point = hash_to_curve_point(&a).unwrap();
        assert_eq!(point.len(), 65);
        let hw = EcdhHardware.derive(SlotId::A, &point).unwrap();
        let expected = combine(&a, hw.as_slice().try_into().unwrap(), &SALT, SlotId::A).unwrap();
        let kek = derive_kek(b"123456", &SALT, &PARAMS, SlotId::A, &EcdhHardware).unwrap();
        assert!(kek.matches(&expected));
        let android = derive_kek(b"123456", &SALT, &PARAMS, SlotId::A, &HmacHardware).unwrap();
        assert!(!kek.matches(&android));
    }

    #[test]
    fn the_key_depends_on_pin_salt_and_slot() {
        let base = derive_kek(b"123456", &SALT, &PARAMS, SlotId::A, &HmacHardware).unwrap();
        let other_pin = derive_kek(b"123457", &SALT, &PARAMS, SlotId::A, &HmacHardware).unwrap();
        let other_salt =
            derive_kek(b"123456", &[2; 16], &PARAMS, SlotId::A, &HmacHardware).unwrap();
        let other_slot = derive_kek(b"123456", &SALT, &PARAMS, SlotId::B, &HmacHardware).unwrap();
        assert!(!base.matches(&other_pin));
        assert!(!base.matches(&other_salt));
        assert!(!base.matches(&other_slot));
    }

    #[test]
    fn a_hardware_output_of_the_wrong_length_is_a_hardware_failure() {
        struct Short;
        impl Hardware for Short {
            fn kind(&self) -> HardwareKind {
                HardwareKind::Hmac
            }
            fn derive(&self, _: SlotId, _: &[u8]) -> Result<Zeroizing<Vec<u8>>, HardwareError> {
                Ok(Zeroizing::new(vec![0; 31]))
            }
        }
        assert_eq!(
            derive_kek(b"123456", &SALT, &PARAMS, SlotId::A, &Short).err(),
            Some(KeyError::Hardware)
        );
    }

    #[test]
    fn parameter_bounds_are_inclusive_at_both_ends() {
        let floor = DEVICE_FLOOR;
        assert!(floor.is_within(&floor));
        let at_ceiling = KdfParams {
            memory_kib: 1024 * 1024,
            iterations: 10,
            parallelism: 4,
        };
        assert!(at_ceiling.is_within(&floor));
        for weaker in [
            KdfParams {
                memory_kib: floor.memory_kib - 1,
                ..floor
            },
            KdfParams {
                iterations: floor.iterations - 1,
                ..floor
            },
            KdfParams {
                parallelism: 0,
                ..floor
            },
        ] {
            assert!(!weaker.is_within(&floor), "{weaker:?}");
        }
        for stronger in [
            KdfParams {
                memory_kib: at_ceiling.memory_kib + 1,
                ..at_ceiling
            },
            KdfParams {
                iterations: 11,
                ..at_ceiling
            },
            KdfParams {
                parallelism: 5,
                ..at_ceiling
            },
        ] {
            assert!(!stronger.is_within(&floor), "{stronger:?}");
        }
        assert!(!DEVICE_FLOOR.is_within(&BACKUP_FLOOR));
    }

    #[test]
    fn calibration_returns_the_cheapest_step_that_reaches_the_target() {
        let target = Duration::from_millis(500);
        // Cost grows with memory and iterations; the target is first met at 4x memory and
        // 5 iterations, and the ladder must stop there.
        let mut tried = Vec::new();
        let params = calibrate(&DEVICE_FLOOR, target, |candidate| {
            tried.push(*candidate);
            let cost = u64::from(candidate.memory_kib / 1024) * u64::from(candidate.iterations);
            Ok(Duration::from_millis(cost * 2))
        })
        .unwrap();
        // 64 MiB: 64*i*2 ms >= 500 at i = 4; so the answer is the floor memory with 4 rounds.
        assert_eq!(
            params,
            KdfParams {
                memory_kib: 65_536,
                iterations: 4,
                parallelism: 1
            }
        );
        assert_eq!(tried.len(), 2);
    }

    #[test]
    fn calibration_doubles_memory_when_iterations_run_out() {
        let target = Duration::from_millis(500);
        let params = calibrate(&DEVICE_FLOOR, target, |candidate| {
            // Cost grows with the square of the memory: 10 ms at 64 MiB, 160 ms at 256 MiB,
            // and the first step to reach 500 ms is 512 MiB with 8 iterations.
            let blocks = u64::from(candidate.memory_kib / 65_536);
            Ok(Duration::from_millis(
                blocks * blocks * u64::from(candidate.iterations),
            ))
        })
        .unwrap();
        assert_eq!(
            params,
            KdfParams {
                memory_kib: 524_288,
                iterations: 8,
                parallelism: 1
            }
        );
        assert!(params.is_within(&DEVICE_FLOOR));
    }

    #[test]
    fn calibration_fails_when_even_the_ceiling_is_too_fast() {
        let result = calibrate(&DEVICE_FLOOR, Duration::from_secs(60), |_| {
            Ok(Duration::from_millis(1))
        });
        assert_eq!(result, Err(KeyError::InsufficientMemory));
    }

    #[test]
    fn calibration_never_goes_below_the_floor() {
        let mut seen = Vec::new();
        let _ = calibrate(&BACKUP_FLOOR, Duration::from_secs(2), |candidate| {
            seen.push(*candidate);
            Ok(Duration::from_secs(3))
        });
        assert_eq!(seen.first(), Some(&BACKUP_FLOOR));
        assert!(
            seen.iter()
                .all(|candidate| candidate.is_within(&BACKUP_FLOOR))
        );
    }
}
