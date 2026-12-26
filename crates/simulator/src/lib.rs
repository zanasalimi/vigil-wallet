//! Transaction simulation on revm for Vigil's pre-signing checks.
//!
//! [`simulate`] executes one transaction against chain state supplied through
//! [`StateSource`] and reports what it would do: status, native and token balance changes,
//! approvals, environment-dependent behaviour and proxy implementations to re-check before
//! submission. The crate does no I/O of its own.

#![forbid(unsafe_code)]

mod fixture;
mod guard;
mod outcome;
mod simulate;
mod source;
mod tokens;

pub use fixture::{Fixture, FixtureError};
pub use outcome::{
    Approval, BalanceVerdict, EnvOpcode, EnvRead, Halt, NativeChange, ProxyImplementation,
    RevertReason, SenderBalanceCheck, Simulation, Status, TokenFlow, TokenStandard,
};
pub use revm::context::result::{InvalidHeader, InvalidTransaction};
pub use revm::context_interface::transaction::AccessListItem;
pub use revm::primitives::hardfork::SpecId;
pub use simulate::{Config, EIP1967_IMPLEMENTATION_SLOT, SimulationError, Transaction, simulate};
pub use source::{
    AccountState, BlockContext, StateError, StateSource, blob_base_fee, next_base_fee,
};
