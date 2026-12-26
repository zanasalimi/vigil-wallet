//! The server's Ed25519 key and the signed envelope every `*signed*` endpoint returns.
//!
//! The key is read once at startup from the file `VIGIL_SIGNING_KEY_FILE` names and is kept
//! only in a type that wipes itself on drop. Nothing here formats, logs or returns the seed.

use std::fmt;
use std::path::Path;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use ed25519_dalek::{SigningKey, VerifyingKey};
use sha2::{Digest as _, Sha256};
use vigil_core::signed_response::{ResponseHeader, is_dev_public_key, key_id, sign_response};
use zeroize::Zeroizing;

/// A seed file is 43 characters of base64url plus an optional newline.
const MAX_SEED_FILE_BYTES: u64 = 128;

#[derive(Debug, thiserror::Error)]
pub enum SignerError {
    #[error("the signing key file could not be read")]
    Unreadable,
    #[error("the signing key file does not hold a base64url 32-byte seed")]
    Malformed,
    #[error("the signing key file could not be created")]
    NotCreated,
    #[error(
        "the signing key is the public development key, which only a local build with the dev-key feature accepts"
    )]
    DevKey,
}

pub struct Signer {
    key: SigningKey,
    kid: String,
}

// A derived Debug would print the key.
impl fmt::Debug for Signer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Signer")
            .field("kid", &self.kid)
            .finish_non_exhaustive()
    }
}

impl Signer {
    #[must_use]
    pub fn from_seed(seed: &[u8; 32]) -> Self {
        let key = SigningKey::from_bytes(seed);
        let kid = key_id(&key.verifying_key());
        Self { key, kid }
    }

    /// Reads a base64url seed from `path`.
    ///
    /// # Errors
    ///
    /// `Unreadable` when the file is missing or too large, `Malformed` when its content is
    /// not exactly a 32-byte seed.
    pub fn from_file(path: &Path) -> Result<Self, SignerError> {
        let metadata = std::fs::metadata(path).map_err(|_| SignerError::Unreadable)?;
        if metadata.len() > MAX_SEED_FILE_BYTES {
            return Err(SignerError::Malformed);
        }
        let text = Zeroizing::new(std::fs::read(path).map_err(|_| SignerError::Unreadable)?);
        let trimmed = text.trim_ascii();
        let decoded = Zeroizing::new(
            URL_SAFE_NO_PAD
                .decode(trimmed)
                .map_err(|_| SignerError::Malformed)?,
        );
        let seed: &[u8; 32] = decoded
            .as_slice()
            .try_into()
            .map_err(|_| SignerError::Malformed)?;
        Ok(Self::from_seed(seed))
    }

    /// Refuses the development key, whose seed is public, unless this build has the `dev-key`
    /// feature. A build decision, so no setting of a deployed server can turn it on. Returns
    /// whether the key is in use so the caller can warn.
    ///
    /// # Errors
    ///
    /// `DevKey` when this is the development key and the build does not accept it.
    pub fn check_not_dev_key(&self) -> Result<bool, SignerError> {
        let is_dev = is_dev_public_key(self.key.verifying_key().as_bytes());
        if is_dev && !cfg!(feature = "dev-key") {
            return Err(SignerError::DevKey);
        }
        Ok(is_dev)
    }

    #[must_use]
    pub fn kid(&self) -> &str {
        &self.kid
    }

    #[must_use]
    pub fn verifying_key(&self) -> VerifyingKey {
        self.key.verifying_key()
    }

    /// The JSON envelope bytes for `body`, bound to the request it answers.
    #[must_use]
    pub fn envelope(
        &self,
        request_hash: &[u8; 32],
        header: &ResponseHeader,
        body: &[u8],
    ) -> Vec<u8> {
        sign_response(&self.key, request_hash, header, body)
    }
}

/// Creates a seed file that did not exist before and returns the signer for it.
///
/// # Errors
///
/// `NotCreated` when the file exists already or cannot be written, and when the system
/// cannot supply randomness.
pub fn generate_seed_file(path: &Path) -> Result<Signer, SignerError> {
    use std::io::Write as _;

    let mut seed = Zeroizing::new([0_u8; 32]);
    getrandom::fill(seed.as_mut_slice()).map_err(|_| SignerError::NotCreated)?;
    let mut options = std::fs::OpenOptions::new();
    // `create_new` refuses to overwrite a key that is in use.
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|_| SignerError::NotCreated)?;
    let encoded = Zeroizing::new(URL_SAFE_NO_PAD.encode(seed.as_slice()));
    file.write_all(encoded.as_bytes())
        .and_then(|()| file.write_all(b"\n"))
        .map_err(|_| SignerError::NotCreated)?;
    Ok(Signer::from_seed(&seed))
}

/// SHA-256 of the public key as 16 groups of 4 lowercase hex characters, the form an operator
/// compares against what an app shows.
#[must_use]
pub fn fingerprint(public_key: &VerifyingKey) -> String {
    let hex: String = Sha256::digest(public_key.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    hex.as_bytes()
        .chunks(4)
        .filter_map(|group| std::str::from_utf8(group).ok())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Unpadded base64url of the 32-byte public key, the body of `/.well-known/vigil-key`.
#[must_use]
pub fn encoded_public_key(public_key: &VerifyingKey) -> String {
    URL_SAFE_NO_PAD.encode(public_key.as_bytes())
}

#[cfg(test)]
mod tests {
    use vigil_core::signed_response::{Binding, PinnedKey, TrustAnchor, VerifyError, verify};

    use super::*;

    const SEED: [u8; 32] = [7; 32];

    fn header() -> ResponseHeader {
        ResponseHeader {
            chain_id: 1,
            block_number: 2,
            issued_at: 1_000,
            expires_at: 1_060,
        }
    }

    fn anchor(signer: &Signer) -> TrustAnchor {
        TrustAnchor::from_keys(vec![PinnedKey {
            public_key: signer.verifying_key(),
            not_after: u64::MAX,
        }])
    }

    // The committed development seed, public by design; see docs/development.md.
    const DEV_SEED: &str = "loCZ4hNu0yo1-99VB53uDsyeKcRlOBPrmoWZnc3omys";

    fn dev_signer() -> Signer {
        let seed = URL_SAFE_NO_PAD.decode(DEV_SEED).unwrap();
        Signer::from_seed(seed.as_slice().try_into().unwrap())
    }

    // Run with and without the feature: nothing at run time can change which build this is.
    #[test]
    fn the_development_key_starts_only_a_build_made_for_it() {
        let signer = dev_signer();
        assert_eq!(signer.kid(), "428e02c6bfc0ce1c");
        let checked = signer.check_not_dev_key();
        if cfg!(feature = "dev-key") {
            assert!(matches!(checked, Ok(true)));
        } else {
            assert!(matches!(checked, Err(SignerError::DevKey)));
        }
    }

    #[test]
    fn another_key_starts_any_build() {
        let signer = Signer::from_seed(&SEED);
        assert!(matches!(signer.check_not_dev_key(), Ok(false)));
    }

    #[test]
    fn an_envelope_verifies_only_for_the_request_it_answers() {
        let signer = Signer::from_seed(&SEED);
        let request = [1_u8; 32];
        let envelope = signer.envelope(&request, &header(), br#"{"a":1}"#);
        let binding = Binding::Chain {
            chain_id: 1,
            min_block: 2,
        };
        let verified = verify(&envelope, &request, &binding, &anchor(&signer), 1_010).unwrap();
        assert_eq!(verified.body, br#"{"a":1}"#);
        assert_eq!(verified.kid, signer.kid());
        assert_eq!(
            verify(&envelope, &[2_u8; 32], &binding, &anchor(&signer), 1_010),
            Err(VerifyError::BadSignature)
        );
    }

    #[test]
    fn another_servers_key_is_not_trusted() {
        let signer = Signer::from_seed(&SEED);
        let other = Signer::from_seed(&[8; 32]);
        let request = [1_u8; 32];
        let envelope = signer.envelope(&request, &header(), b"{}");
        assert_eq!(
            verify(
                &envelope,
                &request,
                &Binding::Chain {
                    chain_id: 1,
                    min_block: 0
                },
                &anchor(&other),
                1_010
            ),
            Err(VerifyError::UnknownKey)
        );
    }

    #[test]
    fn seed_files_must_be_exactly_a_base64url_seed() {
        let dir = std::env::temp_dir().join(format!("vigil-signer-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, text: &str| {
            let path = dir.join(name);
            std::fs::write(&path, text).unwrap();
            path
        };
        let good = URL_SAFE_NO_PAD.encode(SEED);
        assert_eq!(
            Signer::from_file(&write("good", &format!("{good}\n")))
                .unwrap()
                .kid(),
            Signer::from_seed(&SEED).kid()
        );
        for (name, text) in [
            ("short", URL_SAFE_NO_PAD.encode([7_u8; 31])),
            ("long", URL_SAFE_NO_PAD.encode([7_u8; 33])),
            ("padded", format!("{good}=")),
            ("hex", "07".repeat(32)),
            ("empty", String::new()),
        ] {
            assert!(
                matches!(
                    Signer::from_file(&write(name, &text)),
                    Err(SignerError::Malformed)
                ),
                "{name}"
            );
        }
        assert!(matches!(
            Signer::from_file(&dir.join("missing")),
            Err(SignerError::Unreadable)
        ));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn generate_creates_a_file_and_never_overwrites_one() {
        let dir = std::env::temp_dir().join(format!("vigil-keygen-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("seed");
        let created = generate_seed_file(&path).unwrap();
        assert_eq!(Signer::from_file(&path).unwrap().kid(), created.kid());
        assert!(matches!(
            generate_seed_file(&path),
            Err(SignerError::NotCreated)
        ));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn debug_and_fingerprint_reveal_no_seed() {
        let signer = Signer::from_seed(&SEED);
        let shown = format!("{signer:?}");
        assert!(shown.contains(signer.kid()));
        assert!(!shown.contains("07, 07") && !shown.contains(&URL_SAFE_NO_PAD.encode(SEED)));
        let print = fingerprint(&signer.verifying_key());
        assert_eq!(print.split(' ').count(), 16);
        assert!(print.split(' ').all(|group| group.len() == 4));
        assert!(print.replace(' ', "").starts_with(signer.kid()));
    }
}
