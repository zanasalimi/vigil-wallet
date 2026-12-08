//! Responses signed at call time with the development key, one per verification outcome, so
//! the development screen can show every result against the real clock. Compiled only into
//! development builds, and only into the native signer surface. Without the `dev-fixtures`
//! feature the list is empty, so release builds carry no development key and no signing code
//! for it.

use crate::ResponseBinding;

#[cfg(feature = "dev-fixtures")]
const REQUEST_HASH: [u8; 32] = [0x5a; 32];
#[cfg(feature = "dev-fixtures")]
const OTHER_REQUEST_HASH: [u8; 32] = [0xa5; 32];
#[cfg(feature = "dev-fixtures")]
const CHAIN_ID: u64 = 11_155_111;
#[cfg(feature = "dev-fixtures")]
const BLOCK: u64 = 7_311_925;
#[cfg(feature = "dev-fixtures")]
const BODY: &[u8] = br#"{"flags":[],"next":"0","has_more":false,"watcher_head":[]}"#;

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DevFixture {
    pub name: String,
    pub envelope: Vec<u8>,
    pub request_hash: Vec<u8>,
    pub binding: ResponseBinding,
}

#[uniffi::export]
pub fn dev_fixtures() -> Vec<DevFixture> {
    build()
}

#[cfg(not(feature = "dev-fixtures"))]
fn build() -> Vec<DevFixture> {
    Vec::new()
}

#[cfg(feature = "dev-fixtures")]
fn build() -> Vec<DevFixture> {
    use std::time::{SystemTime, UNIX_EPOCH};

    use ed25519_dalek::SigningKey;
    use vigil_core::signed_response::{ResponseHeader, dev_signing_key, sign_response};

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs());
    let dev = dev_signing_key();
    let untrusted = SigningKey::from_bytes(&[0x11; 32]);
    let chain = ResponseBinding::Chain {
        chain_id: CHAIN_ID,
        min_block: BLOCK,
    };
    let header = |issued_at: u64, lifetime: u64| ResponseHeader {
        chain_id: CHAIN_ID,
        block_number: BLOCK,
        issued_at,
        expires_at: issued_at.saturating_add(lifetime),
    };
    let fresh = header(now, 60);
    let valid = sign_response(&dev, &REQUEST_HASH, &fresh, BODY);
    let fixture = |name: &str, envelope: Vec<u8>, request_hash: [u8; 32], binding| DevFixture {
        name: name.to_owned(),
        envelope,
        request_hash: request_hash.to_vec(),
        binding,
    };
    vec![
        fixture("Valid response", valid.clone(), REQUEST_HASH, chain),
        fixture(
            "Tampered body",
            replace(&valid, "\"body\":\"ey", "\"body\":\"eX"),
            REQUEST_HASH,
            chain,
        ),
        fixture(
            "Answer to another request",
            valid.clone(),
            OTHER_REQUEST_HASH,
            chain,
        ),
        fixture(
            "Untrusted key",
            sign_response(&untrusted, &REQUEST_HASH, &fresh, BODY),
            REQUEST_HASH,
            chain,
        ),
        fixture(
            "Unsupported version",
            replace(&valid, "\"v\":1", "\"v\":2"),
            REQUEST_HASH,
            chain,
        ),
        fixture(
            "Another chain",
            valid.clone(),
            REQUEST_HASH,
            ResponseBinding::Chain {
                chain_id: 1,
                min_block: 0,
            },
        ),
        fixture(
            "Stale block",
            valid,
            REQUEST_HASH,
            ResponseBinding::Chain {
                chain_id: CHAIN_ID,
                min_block: BLOCK + 1,
            },
        ),
        fixture(
            "Validity too long",
            sign_response(&dev, &REQUEST_HASH, &header(now, 301), BODY),
            REQUEST_HASH,
            chain,
        ),
        fixture(
            "Issued in the future",
            sign_response(
                &dev,
                &REQUEST_HASH,
                &header(now.saturating_add(120), 60),
                BODY,
            ),
            REQUEST_HASH,
            chain,
        ),
        fixture(
            "Expired",
            sign_response(
                &dev,
                &REQUEST_HASH,
                &header(now.saturating_sub(120), 60),
                BODY,
            ),
            REQUEST_HASH,
            chain,
        ),
        fixture(
            "Not an envelope",
            b"{\"v\":1}".to_vec(),
            REQUEST_HASH,
            chain,
        ),
    ]
}

#[cfg(feature = "dev-fixtures")]
fn replace(envelope: &[u8], from: &str, to: &str) -> Vec<u8> {
    String::from_utf8_lossy(envelope)
        .replacen(from, to, 1)
        .into_bytes()
}
