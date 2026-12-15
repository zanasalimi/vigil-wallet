#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "shared test helpers: each test binary uses a subset and a bad fixture should fail the test"
)]

//! A pair of phones that talk through the text form of their frames, as they do in the app.

use k256::ecdsa::{Signature, SigningKey};
use vigil_core::pairing::{
    Frame, PairError, PairParams, PairSigner, PairedRecord, Pairing, frame_decode, frame_encode,
};

pub const NOW: u64 = 1_800_000_000;
pub const MAIN_LABEL: &str = "Zana's iPhone";
pub const GUARDIAN_LABEL: &str = "Pixel 8";
pub const OWNER_NAME: &str = "Ana";

pub const PARAMS: PairParams = PairParams {
    chain_id: 84_532,
    cooldown_secs: 172_800,
    expiration_secs: 604_800,
};

pub struct Key(pub SigningKey);

impl Key {
    pub fn new(seed: u8) -> Self {
        let mut bytes = [seed; 32];
        // Keep the scalar below the curve order for every seed.
        bytes[0] = 1;
        Self(SigningKey::from_slice(&bytes).unwrap())
    }
}

impl PairSigner for Key {
    fn public_key(&self) -> Result<[u8; 33], PairError> {
        Ok(self
            .0
            .verifying_key()
            .to_sec1_point(true)
            .as_bytes()
            .try_into()
            .unwrap())
    }

    fn sign(&self, digest: &[u8; 32]) -> Result<[u8; 65], PairError> {
        let (signature, recovery) = self.0.sign_prehash_recoverable(digest);
        let low = signature.normalize_s();
        let parity = recovery.is_y_odd() ^ (low != signature);
        let mut out = [0u8; 65];
        out[..64].copy_from_slice(&low.to_bytes());
        out[64] = 27 + u8::from(parity);
        Ok(out)
    }
}

/// The same signature with `s` replaced by `n - s` and the recovery bit flipped: equally valid
/// to a verifier that does not insist on a low `s`.
pub fn with_high_s(signature: [u8; 65]) -> [u8; 65] {
    let low = Signature::from_slice(&signature[..64]).unwrap();
    let high = Signature::from_scalars(low.r().to_bytes(), (-*low.s()).to_bytes()).unwrap();
    let mut out = [0u8; 65];
    out[..64].copy_from_slice(&high.to_bytes());
    out[64] = if signature[64] == 27 { 28 } else { 27 };
    out
}

/// What travels: encoded to text parts and decoded again.
pub fn over_the_wire(frame: &Frame) -> Frame {
    frame_decode(&frame_encode(frame).unwrap()).unwrap()
}

pub struct Phones {
    pub main_key: Key,
    pub guardian_key: Key,
    pub main: Pairing,
    pub guardian: Pairing,
}

pub fn phones(main_seed: u8, guardian_seed: u8) -> Phones {
    let (main_key, guardian_key) = (Key::new(main_seed), Key::new(guardian_seed));
    let main = Pairing::begin_main(&main_key, MAIN_LABEL, OWNER_NAME, PARAMS, NOW).unwrap();
    let guardian = Pairing::begin_guardian(&guardian_key, GUARDIAN_LABEL, NOW).unwrap();
    Phones {
        main_key,
        guardian_key,
        main,
        guardian,
    }
}

/// Runs the three frames. `tamper` may alter the encoded parts of frame `n` (0 to 2) before
/// the receiver reads them. Returns both codes, or the first error.
pub fn run(
    phones: &mut Phones,
    mut tamper: impl FnMut(usize, Vec<String>) -> Vec<String>,
) -> Result<(String, String), String> {
    let fail = |step: &str, error: &dyn std::fmt::Debug| format!("{step}: {error:?}");
    let mut send = |index: usize, frame: &Frame| -> Result<Frame, String> {
        let parts = tamper(index, frame_encode(frame).map_err(|e| fail("encode", &e))?);
        frame_decode(&parts).map_err(|e| fail("decode", &e))
    };
    let commit = phones
        .main
        .frame(&phones.main_key, NOW)
        .map_err(|e| fail("main frame 1", &e))?;
    let commit = send(0, &commit)?;
    phones
        .guardian
        .accept(commit, NOW)
        .map_err(|e| fail("guardian accept 1", &e))?;
    let answer = phones
        .guardian
        .frame(&phones.guardian_key, NOW)
        .map_err(|e| fail("guardian frame 2", &e))?;
    let answer = send(1, &answer)?;
    phones
        .main
        .accept(answer, NOW)
        .map_err(|e| fail("main accept 2", &e))?;
    let reveal = phones
        .main
        .frame(&phones.main_key, NOW)
        .map_err(|e| fail("main frame 3", &e))?;
    let reveal = send(2, &reveal)?;
    phones
        .guardian
        .accept(reveal, NOW)
        .map_err(|e| fail("guardian accept 3", &e))?;
    let main_code = phones.main.code(NOW).map_err(|e| fail("main code", &e))?;
    let guardian_code = phones
        .guardian
        .code(NOW)
        .map_err(|e| fail("guardian code", &e))?;
    Ok((main_code, guardian_code))
}

pub fn untouched(_: usize, parts: Vec<String>) -> Vec<String> {
    parts
}

pub fn confirm_both(phones: &mut Phones) -> (PairedRecord, PairedRecord) {
    (
        phones.main.confirm(true, NOW).unwrap().unwrap(),
        phones.guardian.confirm(true, NOW).unwrap().unwrap(),
    )
}
