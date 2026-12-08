//! The EIP-7702 delegate allow-list. It is compiled in, reviewed per chain and changed only
//! through a pull request with a security review. Neither the server nor JavaScript can add
//! to it, so a compromised backend cannot make a malicious delegate look acceptable.

use alloy_primitives::Address;

/// Delegates reviewed for each chain. Empty until one has been through review.
const ALLOWED: &[(u64, &[Address])] = &[];

/// The reviewed delegates for `chain_id`.
pub fn allow_list(chain_id: u64) -> &'static [Address] {
    ALLOWED
        .iter()
        .find(|(chain, _)| *chain == chain_id)
        .map_or(&[], |(_, list)| *list)
}

/// Whether an authorisation to `delegate` may be signed. Pointing an account at the zero
/// address clears its delegation, which is the only way to undo a malicious one, so it needs
/// no entry.
pub fn permits(list: &[Address], delegate: &Address) -> bool {
    delegate.is_zero() || list.contains(delegate)
}
