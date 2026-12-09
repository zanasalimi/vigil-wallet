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
    BASE, BASE_SEPOLIA, DELAY_MASTER_COPY, MODULE_PROXY_FACTORY, MULTISEND_CALL_ONLY, Operation,
    PAD_DEPLOYER, PAD_OWNER, SAFE_PROXY_FACTORY, pad_vaults,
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
            address!("f13aad1559b94f4e87ad7af59602ec5beee2c800"),
            address!("622a3e6fa32f9040ea380e0a05bb70148670265e"),
            address!("28d5e6114fa4c79cca70d15ee0a320eb24bfee7e"),
            address!("f3153181612b6e61a491295140e84d273f0f86cf"),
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

#[test]
fn the_deployer_is_pinned_and_is_not_the_burn_address() {
    assert_eq!(
        PAD_DEPLOYER,
        address!("E8a6Ea49A7009707eF31F3177972E99f0797Ad80")
    );
    assert_ne!(PAD_DEPLOYER, PAD_OWNER);
}

#[test]
fn the_safe_is_created_with_the_deployer_as_its_only_owner() {
    for pad in pad_vaults(BASE_SEPOLIA) {
        let call = &pad.steps[0].data;
        assert!(call.windows(20).any(|w| w == PAD_DEPLOYER.as_slice()));
        assert!(!call.windows(20).any(|w| w == PAD_OWNER.as_slice()));
    }
}

#[test]
fn the_handover_enables_the_delay_then_swaps_the_deployer_for_the_burn_address() {
    for pad in pad_vaults(BASE_SEPOLIA) {
        let tx = &pad.handover;
        assert_eq!(tx.safe, pad.safe);
        assert_eq!(tx.to, MULTISEND_CALL_ONLY);
        assert_eq!(tx.operation, Operation::DelegateCall);
        assert!(tx.nonce.is_zero());
        assert_eq!(tx.chain_id, BASE_SEPOLIA);
        let enable = tx
            .data
            .windows(20)
            .position(|w| w == pad.delay.as_slice())
            .unwrap();
        let swap = tx
            .data
            .windows(20)
            .position(|w| w == PAD_OWNER.as_slice())
            .unwrap();
        assert!(enable < swap);
        // swapOwner(prevOwner, oldOwner, newOwner): the sentinel, the deployer, the burn address.
        let sentinel = address!("0000000000000000000000000000000000000001");
        let old = tx
            .data
            .windows(20)
            .position(|w| w == PAD_DEPLOYER.as_slice())
            .unwrap();
        let prev = tx
            .data
            .windows(20)
            .position(|w| w == sentinel.as_slice())
            .unwrap();
        assert!(prev < old && old < swap);
    }
}
