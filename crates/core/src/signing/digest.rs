use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RequestKind {
    Transaction,
    PersonalMessage,
    TypedData,
}

impl RequestKind {
    fn byte(self) -> u8 {
        match self {
            Self::Transaction => 0x01,
            Self::PersonalMessage => 0x02,
            Self::TypedData => 0x03,
        }
    }
}

/// `SHA-256("vigil-sign-v1" || kind || chain_id as u64 big-endian || payload)`. The server
/// computes the same digest from the bytes it simulated, so a verdict for one request cannot
/// be attached to another.
pub fn signing_digest(kind: RequestKind, chain_id: u64, payload: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(b"vigil-sign-v1");
    hasher.update([kind.byte()]);
    hasher.update(chain_id.to_be_bytes());
    hasher.update(payload);
    hasher.finalize().into()
}

#[cfg(test)]
mod tests {
    use alloy_primitives::hex;

    use super::*;

    // Computed outside this crate with Node's SHA-256 over the documented byte layout.
    #[test]
    fn transaction_digest_known_answer() {
        assert_eq!(
            signing_digest(RequestKind::Transaction, 11_155_111, &hex!("deadbeef")),
            hex!("2b60ac74acfa272d08b1b3a71f43c5244c6f3e8f460d682024eb2753c7682d0c")
        );
    }

    #[test]
    fn personal_message_digest_known_answer() {
        assert_eq!(
            signing_digest(RequestKind::PersonalMessage, 1, b"hello"),
            hex!("9b4fef296b2afb795d8ccf80d7e10535a793f89d1b120150b37518b977290918")
        );
    }

    #[test]
    fn kind_chain_and_payload_each_change_the_digest() {
        let base = signing_digest(RequestKind::Transaction, 1, b"x");
        assert_ne!(base, signing_digest(RequestKind::TypedData, 1, b"x"));
        assert_ne!(base, signing_digest(RequestKind::Transaction, 2, b"x"));
        assert_ne!(base, signing_digest(RequestKind::Transaction, 1, b"y"));
    }
}
