//! Minimal, bounds-checked reader for ABI-encoded arguments. Every accessor returns `None`
//! instead of panicking, and array lengths are checked against the bytes that remain so a
//! hostile length can never drive allocation.
//!
//! A reader made with [`Args::lenient`] reads values the way contracts built with the original
//! ABI decoder do (padding ignored, any non-zero bool true, narrow integers masked) and notes
//! on the shared flag when a word was not canonical. Contracts such as USDT, WETH9 and many
//! NFT collections accept those encodings, so a request using one must still be read as what
//! it would do there.
use std::cell::Cell;

use alloy_primitives::{Address, U256};

#[derive(Clone, Copy)]
pub(crate) struct Args<'a> {
    data: &'a [u8],
    non_canonical: Option<&'a Cell<bool>>,
}

impl<'a> Args<'a> {
    /// A reader that rejects any word that is not canonical.
    pub(crate) fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            non_canonical: None,
        }
    }

    /// A reader that accepts non-canonical words and sets `flag` when it meets one.
    pub(crate) fn lenient(data: &'a [u8], flag: &'a Cell<bool>) -> Self {
        Self {
            data,
            non_canonical: Some(flag),
        }
    }

    fn rooted(&self, data: &'a [u8]) -> Self {
        Self { data, ..*self }
    }

    /// Records a non-canonical word; `false` when this reader does not accept them.
    fn tolerate(&self) -> bool {
        self.non_canonical.is_some_and(|flag| {
            flag.set(true);
            true
        })
    }

    pub(crate) fn word(&self, index: usize) -> Option<[u8; 32]> {
        let start = index.checked_mul(32)?;
        let end = start.checked_add(32)?;
        self.data.get(start..end)?.try_into().ok()
    }

    pub(crate) fn uint(&self, index: usize) -> Option<U256> {
        self.word(index).map(U256::from_be_bytes)
    }

    /// A `uintN` value, masked to `bits` bits. Bits above that are non-canonical.
    pub(crate) fn uint_bits(&self, index: usize, bits: usize) -> Option<U256> {
        let value = self.uint(index)?;
        if value.bit_len() <= bits {
            return Some(value);
        }
        self.tolerate()
            .then(|| value & ((U256::ONE << bits) - U256::ONE))
    }

    pub(crate) fn small(&self, index: usize, bits: usize) -> Option<u64> {
        u64::try_from(self.uint_bits(index, bits)?).ok()
    }

    pub(crate) fn address(&self, index: usize) -> Option<Address> {
        let word = self.word(index)?;
        let (pad, addr) = word.split_at(12);
        if pad.iter().any(|b| *b != 0) && !self.tolerate() {
            return None;
        }
        Some(Address::from_slice(addr))
    }

    pub(crate) fn boolean(&self, index: usize) -> Option<bool> {
        let value = self.uint(index)?;
        if value.is_zero() {
            return Some(false);
        }
        if value != U256::ONE && !self.tolerate() {
            return None;
        }
        Some(true)
    }

    fn offset(&self, index: usize) -> Option<usize> {
        let value = usize::try_from(self.uint(index)?).ok()?;
        (value <= self.data.len()).then_some(value)
    }

    /// Reads the head word at `index` as an offset to a dynamic `bytes` value.
    pub(crate) fn bytes(&self, index: usize) -> Option<&'a [u8]> {
        self.bytes_at(self.offset(index)?)
    }

    fn bytes_at(&self, start: usize) -> Option<&'a [u8]> {
        let rest = self.rooted(self.data.get(start..)?);
        let len = usize::try_from(rest.uint(0)?).ok()?;
        rest.data.get(32..)?.get(..len)
    }

    /// Reads the head word at `index` as an offset to a dynamic array and returns a reader
    /// over its elements together with the element count.
    pub(crate) fn array(&self, index: usize) -> Option<(Args<'a>, usize)> {
        let rest = self.rooted(self.data.get(self.offset(index)?..)?);
        let count = usize::try_from(rest.uint(0)?).ok()?;
        let body = rest.data.get(32..)?;
        // Each element needs at least one head word, which bounds `count` by the input size.
        (count.checked_mul(32)? <= body.len()).then_some((self.rooted(body), count))
    }

    /// Reads the head word at `index` as an offset to a dynamic tuple and returns a reader
    /// rooted at it.
    pub(crate) fn tuple(&self, index: usize) -> Option<Args<'a>> {
        Some(self.rooted(self.data.get(self.offset(index)?..)?))
    }

    /// Reads the static tuple that starts at word `index`.
    pub(crate) fn inline(&self, index: usize) -> Option<Args<'a>> {
        Some(self.rooted(self.data.get(index.checked_mul(32)?..)?))
    }

    /// Dynamic `uint256[]` at head word `index`.
    pub(crate) fn uint_array(&self, index: usize) -> Option<Vec<U256>> {
        let (body, count) = self.array(index)?;
        (0..count).map(|i| body.uint(i)).collect()
    }
}
