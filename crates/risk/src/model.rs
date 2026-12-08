//! Minimal input types describing what a transaction or signature would do.
//!
//! These are deliberately local: the decoder and simulator crates map their own output onto
//! them.

use alloy_primitives::{Address, U256};

use crate::facts::Facts;

/// A balance-bearing asset of the signing account.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Asset {
    Native,
    Token(Address),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    In,
    Out,
}

/// One simulated change of the signing account's balance. Fees are not included.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Delta {
    pub asset: Asset,
    pub direction: Direction,
    pub amount: U256,
    /// Who received (for `Out`) or sent (for `In`) the asset, when the simulator saw it.
    pub counterparty: Option<Address>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GrantKind {
    /// `approve`, or an allowance seen in simulation.
    Allowance,
    /// A signed EIP-2612 permit; `expiry` is unix seconds, `u64::MAX` for never.
    Permit { expiry: u64 },
    /// A Permit2 entry. Its amount is a `uint160`, so the unlimited threshold is lower.
    Permit2 { expiry: u64 },
    /// `setApprovalForAll(true)`: every item of the collection.
    OperatorForAll,
}

/// Permission for `spender` to move assets of `token`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Grant {
    pub token: Address,
    pub spender: Address,
    /// `U256::MAX` for `OperatorForAll`.
    pub amount: U256,
    pub kind: GrantKind,
}

/// Items taken from the decoded transaction or message, not from simulation.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    Grant(Grant),
    /// EIP-7702 authorization to run `delegate`'s code as the signing account.
    Delegate7702 {
        delegate: Address,
    },
    /// The transaction calls this contract with calldata, whatever the call does.
    Call {
        target: Address,
    },
}

/// What the simulator observed.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Effects {
    pub deltas: Vec<Delta>,
    /// Allowances that exist after the transaction and did not before, including ones granted
    /// inside nested calls.
    pub approvals: Vec<Grant>,
    /// The minimum output a swap enforces on-chain, when the decoder could read it.
    pub swap_min_out: Option<U256>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Simulation {
    /// No simulation result is available (backend unreachable, verdict invalid or expired).
    Unavailable,
    /// The simulator ran and could not produce a result.
    Failed,
    /// The transaction would revert on the simulated state.
    Reverted,
    Succeeded(Effects),
}

/// The site asking for the signature.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Origin {
    pub domain: String,
    pub phishing_listed: bool,
}

/// Everything the rule engine needs for one request.
#[derive(Clone, Debug)]
pub struct RiskInput {
    /// The chain the request is for; the EIP-7702 allow-list is kept per chain.
    pub chain_id: u64,
    /// Unix seconds, supplied by the caller.
    pub now: u64,
    pub actions: Vec<Action>,
    pub simulation: Simulation,
    pub origin: Option<Origin>,
    pub facts: Facts,
}
