//! The allow-list is the one place that decides which EIP-7702 delegates are acceptable.

use alloy_primitives::{Address, address};
use vigil_core::eip7702::{allow_list, permits};

const DELEGATE: Address = address!("00000000000000000000000000000000de1E6A7E");
const OTHER: Address = address!("0000000000000000000000000000000000000B0b");

#[test]
fn list_is_empty_on_every_supported_chain() {
    for chain in [
        1u64, 8453, 42161, 10, 137, 11_155_111, 84532, 421_614, 11_155_420, 80002, 0,
    ] {
        assert!(allow_list(chain).is_empty(), "chain {chain}");
    }
}

#[test]
fn zero_address_is_always_permitted() {
    assert!(permits(&[], &Address::ZERO));
    assert!(permits(&[DELEGATE], &Address::ZERO));
}

#[test]
fn only_listed_delegates_are_permitted() {
    assert!(!permits(&[], &DELEGATE));
    assert!(permits(&[DELEGATE], &DELEGATE));
    assert!(!permits(&[DELEGATE], &OTHER));
}
