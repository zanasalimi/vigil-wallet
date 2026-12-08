//! Risk rules, address-poisoning similarity and intent check.
//!
//! Pure library: no network, storage or clock. Everything time-dependent takes `now` from
//! the caller so results are reproducible.
#![forbid(unsafe_code)]

pub mod facts;
pub mod intent;
pub mod model;
pub mod poisoning;
pub mod reason;
pub mod rules;
pub mod spender;
pub mod tokens;

mod text;

pub use alloy_primitives::{Address, U256};
