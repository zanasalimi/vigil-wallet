#![forbid(unsafe_code)]
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use alloy_primitives::{Address, address};
use std::collections::HashSet;
use vigil_core::vault::{
    BASE, BASE_SEPOLIA, DELAY_MASTER_COPY, MODULE_PROXY_FACTORY, PAD_OWNER, SAFE_PROXY_FACTORY,
    pad_vaults,
};

#[test]
fn the_test_network_has_four_distinct_pads() {
    let pads = pad_vaults(BASE_SEPOLIA);
    assert_eq!(pads.len(), 4);
    let safes: HashSet<Address> = pads.iter().map(|p| p.safe).collect();
    let delays: HashSet<Address> = pads.iter().map(|p| p.delay).collect();
    assert_eq!(safes.len(), 4);
    assert_eq!(delays.len(), 4);
}

#[test]
fn other_networks_have_none() {
    assert!(pad_vaults(BASE).is_empty());
    assert!(pad_vaults(1).is_empty());
    assert!(pad_vaults(0).is_empty());
}

#[test]
fn the_pads_are_pinned_so_a_change_to_the_derivation_is_noticed() {
    let pads = pad_vaults(BASE_SEPOLIA);
    let safes: Vec<Address> = pads.iter().map(|p| p.safe).collect();
    assert_eq!(
        safes,
        vec![
            address!("631258e36ed96ca725dd6c65c389e0af897e9c89"),
            address!("0f7d9ebfe008fdc185ad6ece83f0c694410d0c7e"),
            address!("74bae0fb94af6f25ce794a0bc0f14ca488a23b11"),
            address!("4105ec7f97ac0acdfa1b0d2ce5f2d43425aae9cd"),
        ]
    );
}

#[test]
fn the_owner_is_the_burn_address_and_no_phone_can_sign_for_it() {
    assert_eq!(
        PAD_OWNER,
        address!("000000000000000000000000000000000000dEaD")
    );
}

#[test]
fn each_pad_deploys_with_two_factory_calls_to_the_pinned_factories() {
    for pad in pad_vaults(BASE_SEPOLIA) {
        assert_eq!(pad.steps.len(), 2);
        assert_eq!(pad.steps[0].to, SAFE_PROXY_FACTORY);
        assert_eq!(pad.steps[1].to, MODULE_PROXY_FACTORY);
        assert!(pad.steps.iter().all(|s| s.value.is_zero()));
        // The module factory is told to clone the pinned Delay.
        let call = &pad.steps[1].data;
        assert!(call.windows(20).any(|w| w == DELAY_MASTER_COPY.as_slice()));
    }
}

#[test]
fn the_list_is_the_same_on_every_call() {
    assert_eq!(pad_vaults(BASE_SEPOLIA), pad_vaults(BASE_SEPOLIA));
}
