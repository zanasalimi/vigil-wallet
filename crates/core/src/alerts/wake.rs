//! Deciding on a push whether a flag page is worth a notification, with no persona open.
//!
//! Privacy: the only thing readable while locked is the install's union filter and its salt.
//! The filter has a fixed size and always holds 512 entry hashes, 256 per slot, whatever either
//! persona uses and whether a second persona exists, and each entry is a keccak hash that
//! includes a random per-install salt. A reader of the filter therefore sees neither which
//! addresses are watched nor how many personas there are; only code that already knows a
//! candidate address and the salt can test it, and the common contracts every slot includes
//! make a hit on those mean nothing. A persona's vault Safes are in the filter like any other
//! address, so the fixed fill does not change and a reader cannot tell a vault from a spender.
//! A vault flag therefore wakes only the installs that watch that Safe: anyone can queue
//! withdrawals on a vault of their own for a few cents, and a notification that fires for
//! strangers' vaults teaches users to switch the real one off.

use super::flags::{FlagKind, FlagPage};
use crate::keys::filter::{FILTER_LEN, contains_any};

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum WakeError {
    #[error("the install salt must be 32 bytes")]
    BadSalt,
    #[error("the filter has the wrong size")]
    BadFilter,
}

/// Whether anything in `page` should raise the fixed notification: any flag of a kind this
/// build does not know, and any flag whose chain and address may be in the filter, a vault's
/// Safe included.
/// A filter hit is only likely, about one in a hundred for an unrelated address, so a wake can
/// lead to no alert; the match against the open persona decides what the user sees.
///
/// # Errors
///
/// `BadSalt` or `BadFilter` when the install state has the wrong size.
pub fn wake_matches_page(
    page: &FlagPage,
    install_salt: &[u8],
    filter: &[u8],
) -> Result<bool, WakeError> {
    let salt: &[u8; 32] = install_salt.try_into().map_err(|_| WakeError::BadSalt)?;
    if filter.len() != FILTER_LEN {
        return Err(WakeError::BadFilter);
    }
    Ok(page.flags.iter().any(|flag| {
        flag.kind == FlagKind::Unknown
            || contains_any(salt, filter, [(flag.chain_id, &flag.address)])
    }))
}
