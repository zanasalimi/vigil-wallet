//! Minimal, bounds-checked reader for ABI-encoded arguments. Every accessor returns `None`
//! instead of panicking, and array lengths are checked against the bytes that remain so a
//! hostile length can never drive allocation.
use alloy_primitives::{Address, U256};

#[derive(Clone, Copy)]
pub(crate) struct Args<'a>(&'a [u8]);

impl<'a> Args<'a> {
    pub(crate) fn new(data: &'a [u8]) -> Self {
        Self(data)
    }

    pub(crate) fn word(&self, index: usize) -> Option<[u8; 32]> {
        let start = index.checked_mul(32)?;
        let end = start.checked_add(32)?;
        self.0.get(start..end)?.try_into().ok()
    }

    pub(crate) fn uint(&self, index: usize) -> Option<U256> {
        self.word(index).map(U256::from_be_bytes)
    }

    /// A `uintN` value: `None` if it does not fit in `bits` bits.
    pub(crate) fn uint_bits(&self, index: usize, bits: usize) -> Option<U256> {
        let value = self.uint(index)?;
        (value.bit_len() <= bits).then_some(value)
    }

    pub(crate) fn small(&self, index: usize, bits: usize) -> Option<u64> {
        u64::try_from(self.uint_bits(index, bits)?).ok()
    }

    pub(crate) fn address(&self, index: usize) -> Option<Address> {
        let word = self.word(index)?;
        let (pad, addr) = word.split_at(12);
        pad.iter()
            .all(|b| *b == 0)
            .then(|| Address::from_slice(addr))
    }

    pub(crate) fn boolean(&self, index: usize) -> Option<bool> {
        match self.uint(index)? {
            v if v.is_zero() => Some(false),
            v if v == U256::ONE => Some(true),
            _ => None,
        }
    }

    fn offset(&self, index: usize) -> Option<usize> {
        let value = usize::try_from(self.uint(index)?).ok()?;
        (value <= self.0.len()).then_some(value)
    }

    /// Reads the head word at `index` as an offset to a dynamic `bytes` value.
    pub(crate) fn bytes(&self, index: usize) -> Option<&'a [u8]> {
        self.bytes_at(self.offset(index)?)
    }

    fn bytes_at(&self, start: usize) -> Option<&'a [u8]> {
        let rest = self.0.get(start..)?;
        let len = usize::try_from(Args(rest).uint(0)?).ok()?;
        rest.get(32..)?.get(..len)
    }

    /// Reads the head word at `index` as an offset to a dynamic array and returns a reader
    /// over its elements together with the element count.
    pub(crate) fn array(&self, index: usize) -> Option<(Args<'a>, usize)> {
        let rest = self.0.get(self.offset(index)?..)?;
        let count = usize::try_from(Args(rest).uint(0)?).ok()?;
        let body = rest.get(32..)?;
        // Each element needs at least one head word, which bounds `count` by the input size.
        (count.checked_mul(32)? <= body.len()).then_some((Args(body), count))
    }

    /// Reads the head word at `index` as an offset to a dynamic tuple and returns a reader
    /// rooted at it.
    pub(crate) fn tuple(&self, index: usize) -> Option<Args<'a>> {
        Some(Args(self.0.get(self.offset(index)?..)?))
    }

    /// Reads the static tuple that starts at word `index`.
    pub(crate) fn inline(&self, index: usize) -> Option<Args<'a>> {
        Some(Args(self.0.get(index.checked_mul(32)?..)?))
    }

    /// Dynamic `uint256[]` at head word `index`.
    pub(crate) fn uint_array(&self, index: usize) -> Option<Vec<U256>> {
        let (body, count) = self.array(index)?;
        (0..count).map(|i| body.uint(i)).collect()
    }
}
