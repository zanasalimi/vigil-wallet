//! The calls a vault's owner, the guardian and any relayer make on the Delay.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use alloy_primitives::{Address, U256, address, hex, keccak256};
use vigil_core::decode::{Call, SafeAdminFn, decode_calldata};
use vigil_core::policy::{ReasonCode, SignError};
use vigil_core::vault::{
    DelayItem, DelayState, MULTISEND_CALL_ONLY, Operation, VaultConfig, VaultParams,
    delay_execute_call, delay_queue_call, delay_release_request, delay_skip_expired_call,
    guardian_cancel_call, vault_plan,
};

const OWNER: Address = address!("f39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const GUARDIAN: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");
const FRIEND: Address = address!("3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");

fn config() -> VaultConfig {
    vault_plan(&VaultParams {
        chain_id: 84_532,
        owner: OWNER,
        guardian: GUARDIAN,
        cooldown_secs: 86_400,
        salt: vec![1; 32],
    })
    .unwrap()
    .config
}

fn item() -> DelayItem {
    DelayItem {
        to: FRIEND,
        value: U256::from(1_000),
        data: hex!("a9059cbb").to_vec(),
        operation: Operation::Call,
    }
}

fn state(tx_nonce: u64, queue_nonce: u64) -> DelayState {
    DelayState {
        tx_nonce: U256::from(tx_nonce),
        queue_nonce: U256::from(queue_nonce),
        cooldown: 86_400,
        expiration: 604_800,
        head_timestamp: 1_700_000_000,
    }
}

fn reasons(error: SignError) -> Vec<ReasonCode> {
    match error {
        SignError::Refused { reasons } => reasons,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

#[test]
fn queue_and_execute_carry_the_withdrawal_unchanged() {
    let c = config();
    let queue = delay_queue_call(&c, &item()).unwrap();
    assert_eq!(queue.to, c.delay);
    assert_eq!(queue.value, U256::ZERO);
    assert_eq!(
        queue.data[..4],
        keccak256("execTransactionFromModule(address,uint256,bytes,uint8)")[..4]
    );
    let execute = delay_execute_call(&c, &item()).unwrap();
    assert_eq!(execute.to, c.delay);
    assert_eq!(
        execute.data[..4],
        keccak256("executeNextTx(address,uint256,bytes,uint8)")[..4]
    );
    // Same arguments, only the selector differs.
    assert_eq!(queue.data[4..], execute.data[4..]);
    assert_eq!(U256::from_be_slice(&queue.data[36..68]), U256::from(1_000));
    assert!(queue.data.windows(4).any(|w| w == hex!("a9059cbb")));
}

#[test]
fn a_withdrawal_may_not_delegate_or_touch_the_vault() {
    let c = config();
    let delegate = DelayItem {
        operation: Operation::DelegateCall,
        ..item()
    };
    let to_safe = DelayItem {
        to: c.safe,
        ..item()
    };
    let to_delay = DelayItem {
        to: c.delay,
        ..item()
    };
    for call in [delay_queue_call, delay_execute_call] {
        assert_eq!(
            reasons(call(&c, &delegate).unwrap_err()),
            vec![ReasonCode::SafeDelegatecall]
        );
        assert_eq!(
            reasons(call(&c, &to_safe).unwrap_err()),
            vec![ReasonCode::SafeAdminCall]
        );
        assert_eq!(
            reasons(call(&c, &to_delay).unwrap_err()),
            vec![ReasonCode::SafeAdminCall]
        );
    }
}

#[test]
fn skip_expired_is_a_bare_call() {
    let c = config();
    let call = delay_skip_expired_call(&c);
    assert_eq!(call.to, c.delay);
    assert_eq!(call.data, keccak256("skipExpired()")[..4]);
    assert_eq!(call.value, U256::ZERO);
}

#[test]
fn the_guardian_cancels_through_the_canceller() {
    let c = config();
    let call = guardian_cancel_call(&c, &state(2, 5), U256::from(3)).unwrap();
    assert_eq!(call.to, c.canceller);
    assert_eq!(call.value, U256::ZERO);
    assert_eq!(call.data[..4], keccak256("cancel(uint256)")[..4]);
    assert_eq!(U256::from_be_slice(&call.data[4..]), U256::from(3));
    assert_eq!(call.data.len(), 36);
    // Cancelling to the queue nonce cancels everything.
    guardian_cancel_call(&c, &state(2, 5), U256::from(5)).unwrap();
}

#[test]
fn cancel_must_land_inside_the_queue() {
    let c = config();
    for bad in [2, 1, 0, 6, u64::MAX] {
        assert_eq!(
            reasons(guardian_cancel_call(&c, &state(2, 5), U256::from(bad)).unwrap_err()),
            vec![ReasonCode::MalformedInput],
            "{bad}"
        );
    }
    assert!(guardian_cancel_call(&c, &state(5, 5), U256::from(5)).is_err());
}

#[test]
fn an_early_release_runs_the_item_and_moves_the_delay_past_it() {
    let c = config();
    let tx = delay_release_request(&c, &state(2, 5), U256::from(4), &item()).unwrap();
    assert_eq!(tx.chain_id, 84_532);
    assert_eq!(tx.safe, c.safe);
    assert_eq!(tx.to, MULTISEND_CALL_ONLY);
    assert_eq!(tx.operation, Operation::DelegateCall);
    assert_eq!(tx.nonce, U256::from(4));
    let Call::MultiSend { txs } = decode_calldata(&tx.data) else {
        panic!("not a batch");
    };
    assert_eq!(txs.len(), 2);
    assert_eq!(
        (txs[0].to, txs[0].value, txs[0].operation),
        (FRIEND, U256::from(1_000), 0)
    );
    assert_eq!((txs[1].to, txs[1].operation), (c.delay, 0));
    // setTxNonce(3): the Delay moves past the released head, nothing further.
    let expected = [
        keccak256("setTxNonce(uint256)")[..4].to_vec(),
        U256::from(3).to_be_bytes::<32>().to_vec(),
    ]
    .concat();
    assert!(
        tx.data
            .windows(expected.len())
            .any(|w| w == expected.as_slice())
    );
    // setTxNonce is not an admin function the decoder knows; it must still read as a call.
    assert!(!matches!(
        txs[1].call,
        Call::SafeAdmin {
            function: SafeAdminFn::EnableModule,
            ..
        }
    ));
}

#[test]
fn nothing_to_release_or_a_bad_item_is_refused() {
    let c = config();
    assert!(delay_release_request(&c, &state(5, 5), U256::ZERO, &item()).is_err());
    let delegate = DelayItem {
        operation: Operation::DelegateCall,
        ..item()
    };
    assert_eq!(
        reasons(delay_release_request(&c, &state(1, 2), U256::ZERO, &delegate).unwrap_err()),
        vec![ReasonCode::SafeDelegatecall]
    );
    let overflow = DelayState {
        tx_nonce: U256::MAX,
        queue_nonce: U256::MAX,
        ..state(0, 0)
    };
    assert!(delay_release_request(&c, &overflow, U256::ZERO, &item()).is_err());
}
