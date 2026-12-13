//! A guardian replacement proposed by the other phone. The salt is read out of the proposed batch, so the
//! input edits a valid proposal byte by byte as well as replacing its data outright, which reaches the
//! checks past the first few bytes of the batch.
#![no_main]

use alloy_primitives::{Address, U256, address};
use libfuzzer_sys::fuzz_target;
use vigil_core::vault::{
    VaultParams, replace_guardian_request, replace_guardian_request_matching, vault_plan,
};

const OWNER: Address = address!("f39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const GUARDIAN: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");
const NEW_GUARDIAN: Address = address!("3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");

fuzz_target!(|data: &[u8]| {
    let Ok(plan) = vault_plan(&VaultParams {
        chain_id: 84_532,
        owner: OWNER,
        guardian: GUARDIAN,
        cooldown_secs: 86_400,
        salt: vec![1; 32],
    }) else {
        return;
    };
    let config = plan.config;
    let owners = [GUARDIAN, OWNER];
    let modules = [config.canceller, config.delay];
    let nonce = U256::from(3);
    let Ok(own) = replace_guardian_request(&config, &owners, &modules, NEW_GUARDIAN, nonce) else {
        return;
    };

    let mut proposed = own.tx;
    let Some((mode, rest)) = data.split_first() else {
        return;
    };
    if mode & 1 == 0 {
        proposed.data = rest.to_vec();
    } else {
        // Each pair is a position in the batch and the byte written there.
        for edit in rest.chunks_exact(3) {
            let at = usize::from(u16::from_be_bytes([edit[0], edit[1]])) % proposed.data.len().max(1);
            if let Some(byte) = proposed.data.get_mut(at) {
                *byte = edit[2];
            }
        }
    }

    // Whatever is accepted must be exactly the proposal, and nothing may panic.
    if let Ok(built) =
        replace_guardian_request_matching(&config, &owners, &modules, NEW_GUARDIAN, nonce, &proposed)
    {
        assert_eq!(built.tx, proposed);
    }
});
