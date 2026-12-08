//! The canceller contract of a vault: its creation code, its address, and the runtime code a
//! correct deployment must have. The bytes come from the Solidity package, whose build is
//! checked against them in CI.

use std::sync::LazyLock;

use alloy_primitives::{Address, B256, hex, keccak256};

use super::abi::{self, Token};
use super::pins::SINGLETON_FACTORY;

/// Decoded once. A corrupt file would decode to nothing, which no chain code equals, so every
/// check against it fails closed; a test pins the sizes.
static CREATION_CODE: LazyLock<Vec<u8>> = LazyLock::new(|| {
    hex::decode(include_str!("../../../../contracts/canceller.creation.hex").trim())
        .unwrap_or_default()
});
/// Runtime code with the three immutable words zeroed.
static RUNTIME_TEMPLATE: LazyLock<Vec<u8>> = LazyLock::new(|| {
    hex::decode(include_str!("../../../../contracts/canceller.runtime.hex").trim())
        .unwrap_or_default()
});
/// Byte offsets of the immutable words in the runtime code.
pub(crate) const SAFE_AT: usize = 146;
pub(crate) const DELAY_AT: usize = 193;
pub(crate) const GUARDIAN_AT: usize = 80;

/// Creation code followed by the constructor arguments, as the CREATE2 factory deploys it.
pub(crate) fn init_code(safe: Address, delay: Address, guardian: Address) -> Vec<u8> {
    let mut code = CREATION_CODE.clone();
    code.extend_from_slice(&abi::encode(&[
        Token::Address(safe),
        Token::Address(delay),
        Token::Address(guardian),
    ]));
    code
}

/// Where the canceller for these three addresses lands when `salt` is used.
pub(crate) fn address(safe: Address, delay: Address, guardian: Address, salt: B256) -> Address {
    SINGLETON_FACTORY.create2(salt, keccak256(init_code(safe, delay, guardian)))
}

/// The runtime code of a correct canceller: the template with the three immutables filled in.
pub(crate) fn expected_runtime(safe: Address, delay: Address, guardian: Address) -> Vec<u8> {
    let mut code = RUNTIME_TEMPLATE.clone();
    for (at, value) in [(SAFE_AT, safe), (DELAY_AT, delay), (GUARDIAN_AT, guardian)] {
        // An immutable address is a 32-byte word with the address in its low 20 bytes.
        if let Some(slot) = code.get_mut(at + 12..at + 32) {
            slot.copy_from_slice(value.as_slice());
        }
    }
    code
}

/// The guardian a canceller is bound to, when `code` is the template with exactly this Safe
/// and Delay filled in and a clean address as the guardian. Anything else, including code that
/// differs by one byte outside the three words, is `None`.
pub(crate) fn guardian_of(code: &[u8], safe: Address, delay: Address) -> Option<Address> {
    if code.len() != RUNTIME_TEMPLATE.len() {
        return None;
    }
    let word = code.get(GUARDIAN_AT..GUARDIAN_AT + 32)?;
    let (padding, guardian) = word.split_at(12);
    if padding.iter().any(|b| *b != 0) {
        return None;
    }
    let guardian = Address::from_slice(guardian);
    (code == expected_runtime(safe, delay, guardian).as_slice()).then_some(guardian)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_template_has_zeroed_immutables() {
        for at in [SAFE_AT, DELAY_AT, GUARDIAN_AT] {
            assert!(
                RUNTIME_TEMPLATE
                    .get(at..at + 32)
                    .is_some_and(|word| word.iter().all(|b| *b == 0))
            );
        }
    }

    #[test]
    fn filling_the_immutables_changes_only_those_bytes() {
        let a = Address::repeat_byte(0x11);
        let code = expected_runtime(a, a, a);
        assert_eq!(code.len(), RUNTIME_TEMPLATE.len());
        let changed = code
            .iter()
            .zip(RUNTIME_TEMPLATE.iter())
            .filter(|(x, y)| x != y)
            .count();
        assert_eq!(changed, 60);
    }

    #[test]
    fn the_guardian_is_read_only_from_code_bound_to_this_safe_and_delay() {
        let (safe, delay, guardian) = (
            Address::repeat_byte(0x11),
            Address::repeat_byte(0x22),
            Address::repeat_byte(0x33),
        );
        let code = expected_runtime(safe, delay, guardian);
        assert_eq!(guardian_of(&code, safe, delay), Some(guardian));
        assert_eq!(guardian_of(&code, delay, safe), None);
        assert_eq!(guardian_of(&code, safe, Address::repeat_byte(0x44)), None);

        let mut altered = code.clone();
        altered[10] ^= 1;
        assert_eq!(guardian_of(&altered, safe, delay), None);
        let mut dirty = code.clone();
        dirty[GUARDIAN_AT] = 1;
        assert_eq!(guardian_of(&dirty, safe, delay), None);
        assert_eq!(guardian_of(&code[1..], safe, delay), None);
        assert_eq!(guardian_of(&[], safe, delay), None);
    }
}
