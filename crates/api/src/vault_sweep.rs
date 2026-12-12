//! Re-reads a sample of watched vaults and drops the ones that no longer protect anyone.
//!
//! The watch set never evicts to make room, so a place held by a vault that was taken apart
//! (the Delay disabled, or a Safe one owner can move alone) would otherwise stay until its
//! owner stopped renewing, which a registrant never does. Only a definite "not a vault" removes
//! an entry; a node that is down or slow removes nothing.

use crate::chain::Chain;
use crate::error::ApiError;
use crate::store::{Store, StoreError};
use crate::vaults::verify_vault;

/// Drops up to `sample` random live entries that fail the vault checks, and returns how many
/// went. A failure has to repeat on a fresh block before it counts, so one odd answer from a
/// node cannot remove a real vault.
///
/// # Errors
///
/// `StoreError` when the database fails.
pub async fn sweep_watch_set(
    store: &Store,
    chain: &dyn Chain,
    now: u64,
    sample: u32,
) -> Result<u32, StoreError> {
    let mut removed = 0;
    for (chain_id, safe, delay) in store.sample_watched(now, sample).await? {
        if !fails_twice(chain, chain_id, safe, delay).await {
            continue;
        }
        if store.unwatch_vault(chain_id, safe, delay).await? {
            removed += 1;
        }
    }
    Ok(removed)
}

async fn fails_twice(
    chain: &dyn Chain,
    chain_id: u64,
    safe: alloy_primitives::Address,
    delay: alloy_primitives::Address,
) -> bool {
    for _ in 0..2 {
        let Ok(head) = chain.head(chain_id).await else {
            return false;
        };
        match verify_vault(chain, chain_id, safe, delay, head).await {
            Ok(()) => return false,
            Err(ApiError::ValidationFailed { .. }) => {}
            Err(_) => return false,
        }
    }
    true
}
