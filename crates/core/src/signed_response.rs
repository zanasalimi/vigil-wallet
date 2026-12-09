//! Signed server responses: the exact signed payload, the JSON envelope that carries it, and
//! verification against the installed trust anchor.

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use ed25519_dalek::{Signature, Signer as _, SigningKey, VerifyingKey};
use serde::Deserialize;
use sha2::{Digest as _, Sha256};

const DOMAIN_TAG: &[u8; 22] = b"VIGIL-SIGNED-RESPONSE\0";
const PAYLOAD_VERSION: u8 = 1;
/// Length of the signed payload in bytes; every field is fixed-length.
pub const PAYLOAD_LEN: usize = 119;
const MAX_ENVELOPE_LEN: usize = 1024 * 1024;
const MAX_LIFETIME_SECS: u64 = 300;
const MAX_CLOCK_LAG_SECS: u64 = 60;

/// Development server key, labelled as such. It is pinned only when the `dev-key` feature is
/// on, and refused as a custom key otherwise. Its signing seed is public and must never sign
/// anything a release build could trust. The key itself exists only in development builds,
/// so the release gate can fail on its bytes; release builds recognise it by digest.
#[cfg(feature = "dev-key")]
pub const DEV_PUBLIC_KEY: [u8; 32] = [
    0x60, 0xdc, 0xb2, 0xcd, 0x51, 0x14, 0xc2, 0xbb, 0x6c, 0x5e, 0xf1, 0xee, 0xc7, 0x0a, 0xbb, 0xa0,
    0xb8, 0xd7, 0x47, 0x40, 0x9b, 0x27, 0x72, 0x6b, 0xc7, 0x29, 0x42, 0xe6, 0x79, 0x4e, 0x22, 0x81,
];

/// SHA-256 of the development public key.
const DEV_KEY_DIGEST: [u8; 32] = [
    0x42, 0x8e, 0x02, 0xc6, 0xbf, 0xc0, 0xce, 0x1c, 0xb8, 0x1a, 0xdd, 0xa4, 0x25, 0xf9, 0x57, 0x11,
    0xec, 0x3a, 0x52, 0xde, 0xfb, 0xb4, 0xcb, 0x25, 0xe5, 0x82, 0xdd, 0x86, 0x30, 0xc7, 0xa5, 0xcb,
];

/// Whether `public_key` is the development server key. Available in every build so a server
/// can refuse to start with a key whose seed is public.
#[must_use]
pub fn is_dev_public_key(public_key: &[u8; 32]) -> bool {
    Sha256::digest(public_key).as_slice() == DEV_KEY_DIGEST
}

#[cfg(feature = "dev-key")]
const DEV_SIGNING_SEED: [u8; 32] = [
    0x96, 0x80, 0x99, 0xe2, 0x13, 0x6e, 0xd3, 0x2a, 0x35, 0xfb, 0xdf, 0x55, 0x07, 0x9d, 0xee, 0x0e,
    0xcc, 0x9e, 0x29, 0xc4, 0x65, 0x38, 0x13, 0xeb, 0x9a, 0x85, 0x99, 0x9d, 0xcd, 0xe8, 0x9b, 0x2b,
];

/// 2028-06-01T00:00:00Z.
#[cfg(feature = "dev-key")]
const DEV_KEY_NOT_AFTER: u64 = 1_843_430_400;

/// The committed development signing key, for local servers and development fixtures.
#[cfg(feature = "dev-key")]
#[must_use]
pub fn dev_signing_key() -> SigningKey {
    SigningKey::from_bytes(&DEV_SIGNING_SEED)
}

/// Why a response was not accepted. Messages are fixed and carry no input.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum VerifyError {
    #[error("the response is not a well-formed signed envelope")]
    Malformed,
    #[error("the response uses an unsupported payload version")]
    UnsupportedVersion,
    #[error("the response is signed by a key that is not trusted")]
    UnknownKey,
    #[error("the response is signed by a key past its validity")]
    KeyExpired,
    #[error("the response signature does not match")]
    BadSignature,
    #[error("the response is bound to another chain")]
    BindingMismatch,
    #[error("the response was computed at an older block than required")]
    StaleBlock,
    #[error("the response validity window is invalid")]
    ValidityTooLong,
    #[error("the response is not valid yet")]
    NotYetValid,
    #[error("the response has expired")]
    Expired,
}

/// The signed fields of a response other than the request and body hashes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ResponseHeader {
    pub chain_id: u64,
    pub block_number: u64,
    pub issued_at: u64,
    pub expires_at: u64,
}

/// What the caller expects the response to be bound to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Binding {
    ChainIndependent,
    Chain { chain_id: u64, min_block: u64 },
}

/// A server public key and the last unix second it is trusted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PinnedKey {
    pub public_key: VerifyingKey,
    pub not_after: u64,
}

/// The set of server keys a response may be signed by.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrustAnchor {
    keys: Vec<PinnedKey>,
}

impl TrustAnchor {
    #[must_use]
    pub fn from_keys(keys: Vec<PinnedKey>) -> Self {
        Self { keys }
    }

    /// Keys compiled into this build. No production key exists yet, so without the `dev-key`
    /// feature the anchor is empty and every response is rejected.
    #[must_use]
    pub fn bundled() -> Self {
        #[cfg(feature = "dev-key")]
        let keys = VerifyingKey::from_bytes(&DEV_PUBLIC_KEY)
            .into_iter()
            .map(|public_key| PinnedKey {
                public_key,
                not_after: DEV_KEY_NOT_AFTER,
            })
            .collect();
        #[cfg(not(feature = "dev-key"))]
        let keys = Vec::new();
        Self { keys }
    }

    /// A single key the user confirmed for a self-hosted backend. It has no expiry: the user
    /// replaces it by confirming another.
    ///
    /// # Errors
    ///
    /// `Malformed` for anything but a 32-byte Ed25519 point of large order, and `UnknownKey`
    /// for the development key in builds that do not pin it.
    pub fn custom(public_key: &[u8]) -> Result<Self, VerifyError> {
        let bytes: &[u8; 32] = public_key.try_into().map_err(|_| VerifyError::Malformed)?;
        let public_key = VerifyingKey::from_bytes(bytes).map_err(|_| VerifyError::Malformed)?;
        if public_key.is_weak() {
            return Err(VerifyError::Malformed);
        }
        if !cfg!(feature = "dev-key") && Sha256::digest(bytes).as_slice() == DEV_KEY_DIGEST {
            return Err(VerifyError::UnknownKey);
        }
        Ok(Self {
            keys: vec![PinnedKey {
                public_key,
                not_after: u64::MAX,
            }],
        })
    }

    #[must_use]
    pub fn contains(&self, public_key: &VerifyingKey) -> bool {
        self.keys
            .iter()
            .any(|pinned| pinned.public_key == *public_key)
    }

    fn find(&self, kid: &str) -> Option<&PinnedKey> {
        self.keys
            .iter()
            .find(|pinned| key_id(&pinned.public_key) == kid)
    }
}

/// A response whose signature, binding and freshness all checked out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedResponse {
    pub body: Vec<u8>,
    pub kid: String,
    pub header: ResponseHeader,
}

/// First 8 bytes of SHA-256 of the public key, as 16 lowercase hex characters.
#[must_use]
pub fn key_id(public_key: &VerifyingKey) -> String {
    Sha256::digest(public_key.as_bytes())
        .iter()
        .take(8)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// The exact bytes the server signs, `PAYLOAD_LEN` long.
#[must_use]
pub fn signed_payload(request_hash: &[u8; 32], header: &ResponseHeader, body: &[u8]) -> Vec<u8> {
    [
        DOMAIN_TAG.as_slice(),
        &[PAYLOAD_VERSION],
        request_hash,
        &header.chain_id.to_be_bytes(),
        &header.block_number.to_be_bytes(),
        &header.issued_at.to_be_bytes(),
        &header.expires_at.to_be_bytes(),
        &Sha256::digest(body),
    ]
    .concat()
}

/// Signs a response and returns the JSON envelope bytes the server sends.
#[must_use]
pub fn sign_response(
    key: &SigningKey,
    request_hash: &[u8; 32],
    header: &ResponseHeader,
    body: &[u8],
) -> Vec<u8> {
    let signature = key.sign(&signed_payload(request_hash, header, body));
    // Every value is digits, lowercase hex or base64url, so none needs JSON escaping.
    format!(
        r#"{{"v":{PAYLOAD_VERSION},"kid":"{}","chain_id":"{}","block_number":"{}","issued_at":"{}","expires_at":"{}","body":"{}","sig":"{}"}}"#,
        key_id(&key.verifying_key()),
        header.chain_id,
        header.block_number,
        header.issued_at,
        header.expires_at,
        URL_SAFE_NO_PAD.encode(body),
        URL_SAFE_NO_PAD.encode(signature.to_bytes()),
    )
    .into_bytes()
}

/// The time a response is judged against. Block time from the app's own RPCs can only move
/// it forward, which can only expire responses, never revive them.
#[must_use]
pub fn effective_now(system_now: u64, chain_time: Option<u64>) -> u64 {
    chain_time.map_or(system_now, |chain| chain.max(system_now))
}

/// Verifies an envelope, stopping at the first failed check: parse, version, key, key expiry,
/// signature over the rebuilt payload, chain binding, time.
///
/// # Errors
///
/// The first check that failed.
pub fn verify(
    envelope: &[u8],
    request_hash: &[u8],
    binding: &Binding,
    anchor: &TrustAnchor,
    now: u64,
) -> Result<VerifiedResponse, VerifyError> {
    let request_hash: &[u8; 32] = request_hash
        .try_into()
        .map_err(|_| VerifyError::Malformed)?;
    let envelope = Envelope::parse(envelope)?;
    if envelope.version != u64::from(PAYLOAD_VERSION) {
        return Err(VerifyError::UnsupportedVersion);
    }
    let pinned = anchor.find(&envelope.kid).ok_or(VerifyError::UnknownKey)?;
    if now > pinned.not_after {
        return Err(VerifyError::KeyExpired);
    }
    let payload = signed_payload(request_hash, &envelope.header, &envelope.body);
    pinned
        .public_key
        .verify_strict(&payload, &envelope.signature)
        .map_err(|_| VerifyError::BadSignature)?;
    check_binding(&envelope.header, binding)?;
    check_time(&envelope.header, now)?;
    Ok(VerifiedResponse {
        body: envelope.body,
        kid: envelope.kid,
        header: envelope.header,
    })
}

fn check_binding(header: &ResponseHeader, binding: &Binding) -> Result<(), VerifyError> {
    match *binding {
        Binding::ChainIndependent => {
            if header.chain_id != 0 || header.block_number != 0 {
                return Err(VerifyError::BindingMismatch);
            }
        }
        Binding::Chain {
            chain_id,
            min_block,
        } => {
            if chain_id == 0 || header.chain_id != chain_id {
                return Err(VerifyError::BindingMismatch);
            }
            if header.block_number < min_block {
                return Err(VerifyError::StaleBlock);
            }
        }
    }
    Ok(())
}

fn check_time(header: &ResponseHeader, now: u64) -> Result<(), VerifyError> {
    let lifetime = header.expires_at.saturating_sub(header.issued_at);
    if lifetime == 0 || lifetime > MAX_LIFETIME_SECS {
        return Err(VerifyError::ValidityTooLong);
    }
    if header.issued_at > now.saturating_add(MAX_CLOCK_LAG_SECS) {
        return Err(VerifyError::NotYetValid);
    }
    if now >= header.expires_at {
        return Err(VerifyError::Expired);
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawEnvelope {
    v: u64,
    kid: String,
    chain_id: String,
    block_number: String,
    issued_at: String,
    expires_at: String,
    body: String,
    sig: String,
}

struct Envelope {
    version: u64,
    kid: String,
    header: ResponseHeader,
    body: Vec<u8>,
    signature: Signature,
}

impl Envelope {
    fn parse(bytes: &[u8]) -> Result<Self, VerifyError> {
        if bytes.len() > MAX_ENVELOPE_LEN {
            return Err(VerifyError::Malformed);
        }
        let raw: RawEnvelope = serde_json::from_slice(bytes).map_err(|_| VerifyError::Malformed)?;
        if raw.kid.len() != 16
            || !raw
                .kid
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        {
            return Err(VerifyError::Malformed);
        }
        let header = ResponseHeader {
            chain_id: parse_decimal(&raw.chain_id)?,
            block_number: parse_decimal(&raw.block_number)?,
            issued_at: parse_decimal(&raw.issued_at)?,
            expires_at: parse_decimal(&raw.expires_at)?,
        };
        let body = decode_base64url(&raw.body)?;
        let signature: [u8; 64] = decode_base64url(&raw.sig)?
            .try_into()
            .map_err(|_| VerifyError::Malformed)?;
        Ok(Self {
            version: raw.v,
            kid: raw.kid,
            header,
            body,
            signature: Signature::from_bytes(&signature),
        })
    }
}

/// Decimal without sign, whitespace or leading zeros, so each value has one spelling.
fn parse_decimal(text: &str) -> Result<u64, VerifyError> {
    let canonical = !text.is_empty()
        && text.bytes().all(|b| b.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'));
    if !canonical {
        return Err(VerifyError::Malformed);
    }
    text.parse().map_err(|_| VerifyError::Malformed)
}

/// Base64url without padding; non-zero trailing bits are rejected so each value has one
/// spelling.
fn decode_base64url(text: &str) -> Result<Vec<u8>, VerifyError> {
    URL_SAFE_NO_PAD
        .decode(text)
        .map_err(|_| VerifyError::Malformed)
}
