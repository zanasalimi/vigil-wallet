#![allow(
    dead_code,
    clippy::unwrap_used,
    reason = "shared test helpers: each test binary uses a subset and a bad fixture should fail the test"
)]

//! The wallet list as native code would hold it, for tests that sign or pair through the
//! session.

use vigil_core::pairing::PairingBook;
use vigil_core_ffi::{Session, WalletError};

/// The id of "Main" in a new persona's list.
pub const MAIN: u32 = 0;

/// The list a persona starts with: "Main" at its first account.
pub fn wallets(session: &Session) -> Vec<u8> {
    session
        .wallet_list_create(PairingBook::empty().encode(), None)
        .unwrap()
        .list
}

/// The EIP-55 address of account `index` (0 to 15) of this persona.
pub fn account(session: &Session, index: u32) -> Result<String, WalletError> {
    let list = wallets_or_locked(session)?;
    let addresses = session.wallet_discovery_addresses(list)?;
    Ok(addresses[usize::try_from(index).unwrap()].clone())
}

fn wallets_or_locked(session: &Session) -> Result<Vec<u8>, WalletError> {
    session
        .wallet_list_create(PairingBook::empty().encode(), None)
        .map(|created| created.list)
}
