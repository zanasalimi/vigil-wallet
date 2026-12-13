//! The contracts every slot always puts in the install's union filter, so a hit on one of them
//! says nothing about which persona, or whether a second one, uses it.

use alloy_primitives::Address;

use crate::decode::{PERMIT2, SEAPORT};
use crate::policy::chain;

/// Contracts that are deployed at one address on every supported chain and that most wallets
/// have approved: Permit2 and the Seaport versions.
fn everywhere() -> impl Iterator<Item = Address> {
    std::iter::once(PERMIT2).chain(SEAPORT)
}

/// Each common contract on each supported chain.
pub(crate) fn common_entries() -> impl Iterator<Item = (u64, Address)> {
    chain::ids().flat_map(|chain_id| everywhere().map(move |address| (chain_id, address)))
}
