//! Strict RLP reading on top of `alloy-rlp`'s canonical header checks.
use alloy_primitives::{Address, U256};
use alloy_rlp::Header;

use super::summary::Refusal;

#[derive(Clone, Copy)]
pub(crate) enum Node<'a> {
    Bytes(&'a [u8]),
    /// Payload of a nested list.
    List(&'a [u8]),
}

impl<'a> Node<'a> {
    pub(crate) fn bytes(self) -> Result<&'a [u8], Refusal> {
        match self {
            Self::Bytes(b) => Ok(b),
            Self::List(_) => Err(Refusal::malformed()),
        }
    }

    pub(crate) fn list(self) -> Result<Vec<Node<'a>>, Refusal> {
        match self {
            Self::List(payload) => items(payload),
            Self::Bytes(_) => Err(Refusal::malformed()),
        }
    }

    pub(crate) fn uint(self) -> Result<U256, Refusal> {
        let bytes = self.bytes()?;
        // Canonical integers have no leading zero byte.
        if bytes.len() > 32 || bytes.first() == Some(&0) {
            return Err(Refusal::malformed());
        }
        Ok(U256::from_be_slice(bytes))
    }

    pub(crate) fn u64(self) -> Result<u64, Refusal> {
        u64::try_from(self.uint()?).map_err(|_| Refusal::malformed())
    }

    /// A 20-byte address, or `None` for the empty string used by contract creation.
    pub(crate) fn optional_address(self) -> Result<Option<Address>, Refusal> {
        match self.bytes()? {
            [] => Ok(None),
            b if b.len() == 20 => Ok(Some(Address::from_slice(b))),
            _ => Err(Refusal::malformed()),
        }
    }

    pub(crate) fn address(self) -> Result<Address, Refusal> {
        self.optional_address()?.ok_or_else(Refusal::malformed)
    }
}

/// Parses `input` as exactly one RLP list and returns its elements.
pub(crate) fn list(mut input: &[u8]) -> Result<Vec<Node<'_>>, Refusal> {
    let header = Header::decode(&mut input).map_err(|_| Refusal::malformed())?;
    if !header.list || header.payload_length != input.len() {
        return Err(Refusal::malformed());
    }
    items(input)
}

fn items(mut payload: &[u8]) -> Result<Vec<Node<'_>>, Refusal> {
    let mut out = Vec::new();
    while !payload.is_empty() {
        let header = Header::decode(&mut payload).map_err(|_| Refusal::malformed())?;
        // For a single byte below 0x80 the header decoder leaves the byte in place, so in every
        // case the body is the next `payload_length` bytes.
        let body = payload
            .get(..header.payload_length)
            .ok_or_else(Refusal::malformed)?;
        payload = payload
            .get(header.payload_length..)
            .ok_or_else(Refusal::malformed)?;
        out.push(if header.list {
            Node::List(body)
        } else {
            Node::Bytes(body)
        });
    }
    Ok(out)
}
