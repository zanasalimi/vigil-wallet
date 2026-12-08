//! The digest a verdict names and the user confirms: what is shown is what is signed.

use sha2::{Digest as _, Sha256};

const TAG: &[u8] = b"vigil-sign-v1";

/// What kind of payload is being signed. The value is part of the digest, so a message can
/// never be passed off as a transaction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SigningKind {
    Transaction = 0x01,
    PersonalMessage = 0x02,
    TypedData = 0x03,
    /// Over the Safe transaction hash.
    SafeTx = 0x04,
    /// Over the vault setup transaction with a zeroed owner signature.
    VaultCreate = 0x05,
}

/// `SHA-256("vigil-sign-v1" || kind || chain_id as u64 big-endian || payload)`.
#[must_use]
pub fn signing_digest(kind: SigningKind, chain_id: u64, payload: &[u8]) -> [u8; 32] {
    Sha256::new()
        .chain_update(TAG)
        .chain_update([kind as u8])
        .chain_update(chain_id.to_be_bytes())
        .chain_update(payload)
        .finalize()
        .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_the_documented_layout() {
        let payload = [0x02, 0xc0];
        let expected: [u8; 32] = Sha256::digest(
            [
                b"vigil-sign-v1".as_slice(),
                &[0x01],
                &1_u64.to_be_bytes(),
                &payload,
            ]
            .concat(),
        )
        .into();
        assert_eq!(
            signing_digest(SigningKind::Transaction, 1, &payload),
            expected
        );
    }

    #[test]
    fn kind_chain_and_payload_all_matter() {
        let base = signing_digest(SigningKind::Transaction, 1, b"a");
        assert_ne!(base, signing_digest(SigningKind::PersonalMessage, 1, b"a"));
        assert_ne!(base, signing_digest(SigningKind::Transaction, 2, b"a"));
        assert_ne!(base, signing_digest(SigningKind::Transaction, 1, b"b"));
    }
}
