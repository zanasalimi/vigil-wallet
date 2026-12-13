//! ABI encoding for the calls the vault code builds. Reading goes through the bounds-checked
//! reader in `decode::abi`.

use alloy_primitives::{Address, U256, keccak256};

/// The values the vault calls carry.
#[derive(Debug, Clone)]
pub(crate) enum Token {
    Uint(U256),
    Address(Address),
    Bool(bool),
    Bytes(Vec<u8>),
    Array(Vec<Token>),
    Tuple(Vec<Token>),
}

impl Token {
    pub(crate) fn uint(value: impl Into<u64>) -> Self {
        Self::Uint(U256::from(value.into()))
    }

    fn is_dynamic(&self) -> bool {
        match self {
            Self::Uint(_) | Self::Address(_) | Self::Bool(_) => false,
            Self::Bytes(_) | Self::Array(_) => true,
            Self::Tuple(items) => items.iter().any(Self::is_dynamic),
        }
    }

    /// Bytes of the head slot when the value is static.
    fn static_len(&self) -> usize {
        match self {
            Self::Tuple(items) => items.iter().map(Self::head_len).sum(),
            _ => 32,
        }
    }

    fn head_len(&self) -> usize {
        if self.is_dynamic() {
            32
        } else {
            self.static_len()
        }
    }

    fn encode_body(&self, out: &mut Vec<u8>) {
        match self {
            Self::Uint(value) => out.extend_from_slice(&value.to_be_bytes::<32>()),
            Self::Address(address) => out.extend_from_slice(address.into_word().as_slice()),
            Self::Bool(value) => out.extend_from_slice(&U256::from(*value).to_be_bytes::<32>()),
            Self::Bytes(bytes) => {
                out.extend_from_slice(&U256::from(bytes.len()).to_be_bytes::<32>());
                out.extend_from_slice(bytes);
                let padding = (32 - bytes.len() % 32) % 32;
                out.resize(out.len() + padding, 0);
            }
            Self::Array(items) => {
                out.extend_from_slice(&U256::from(items.len()).to_be_bytes::<32>());
                encode_into(items, out);
            }
            Self::Tuple(items) => encode_into(items, out),
        }
    }
}

fn encode_into(tokens: &[Token], out: &mut Vec<u8>) {
    let head_len: usize = tokens.iter().map(Token::head_len).sum();
    let mut tail = Vec::new();
    for token in tokens {
        if token.is_dynamic() {
            out.extend_from_slice(&U256::from(head_len + tail.len()).to_be_bytes::<32>());
            token.encode_body(&mut tail);
        } else {
            token.encode_body(out);
        }
    }
    out.extend_from_slice(&tail);
}

/// `abi.encode(tokens...)`.
pub(crate) fn encode(tokens: &[Token]) -> Vec<u8> {
    let mut out = Vec::new();
    encode_into(tokens, &mut out);
    out
}

pub(crate) fn selector(signature: &str) -> [u8; 4] {
    let [a, b, c, d, ..] = keccak256(signature).0;
    [a, b, c, d]
}

/// Calldata for `signature` with `tokens` as its arguments.
pub(crate) fn call(signature: &str, tokens: &[Token]) -> Vec<u8> {
    let mut out = selector(signature).to_vec();
    encode_into(tokens, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_dynamic_values_after_the_head() {
        // transfer-style: (address, bytes) with a three byte payload.
        let encoded = encode(&[Token::Address(Address::ZERO), Token::Bytes(vec![1, 2, 3])]);
        assert_eq!(encoded.len(), 32 * 4);
        assert_eq!(U256::from_be_slice(&encoded[32..64]), U256::from(64));
        assert_eq!(U256::from_be_slice(&encoded[64..96]), U256::from(3));
        assert_eq!(&encoded[96..99], &[1, 2, 3]);
    }

    #[test]
    fn encodes_arrays_of_dynamic_tuples() {
        let item = Token::Tuple(vec![Token::Address(Address::ZERO), Token::Bytes(vec![])]);
        let encoded = encode(&[Token::Array(vec![item.clone(), item])]);
        // offset, length, two element offsets, then each tuple of 3 words.
        assert_eq!(encoded.len(), 32 * (1 + 1 + 2 + 3 + 3));
    }
}
