//! The alert pieces that need the install's state or an open persona, so JavaScript never sees
//! them: the push handler's wake decision, a persona's share of the union filter, and the
//! decoy's address.

use std::str::FromStr;

use alloy_primitives::Address;
use vigil_core::alerts as core_alerts;
use vigil_core::keys as core;

use super::errors::KeyError;
use super::session::Session;
use crate::alerts::verified_page;
use crate::{VerifyError, guarded};

/// Most entries read from the persona's list; when there are more, the newest are kept, as the
/// filter itself does.
const MAX_ENTRIES: usize = 10_000;

/// Push handler, app locked: verifies a flag-feed response against the installed trust anchor
/// and reports whether it deserves the fixed notification. A flag of a kind this build does not
/// know counts; any other flag, vault flags included, counts when its chain and address may be
/// in the install's union filter, which has false positives.
///
/// The filter and salt are install-level and identical for both personas, so this needs no
/// persona to be open and reveals nothing about either.
#[uniffi::export]
pub fn wake_matches(
    envelope: Vec<u8>,
    request_hash: Vec<u8>,
    install_salt: Vec<u8>,
    filter: Vec<u8>,
) -> Result<bool, VerifyError> {
    guarded(move || {
        let page = verified_page(&envelope, &request_hash)?;
        core_alerts::wake_matches_page(&page, &install_salt, &filter)
            .map_err(|_| VerifyError::Internal)
    })
}

/// A contract or token on one chain that a persona wants a wake for.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FilterEntry {
    pub chain_id: String,
    pub address: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FilterUpdate {
    /// The install's union filter, 4 KiB, to store in place of the old one.
    pub filter: Vec<u8>,
    /// This persona's 256 inserts as 32-byte hashes, to keep in its sealed store and pass back
    /// as `previous_inserts` next time.
    pub inserts: Vec<u8>,
}

fn entries(own: &[FilterEntry]) -> Vec<core::FilterEntry> {
    let skip = own.len().saturating_sub(MAX_ENTRIES);
    own.iter()
        .skip(skip)
        .filter_map(|entry| {
            Some(core::FilterEntry {
                chain_id: entry.chain_id.parse().ok()?,
                address: Address::from_str(&entry.address).ok()?,
            })
        })
        .collect()
}

#[uniffi::export]
impl Session {
    /// Replaces this persona's 256 inserts in the install's union filter with `own`, oldest
    /// first, after the contracts every persona always includes, and pads the rest with random
    /// entries. `previous_inserts` is what the last call returned, or empty before the first.
    /// The filter has the same size and fill whatever `own` holds and whether a second persona
    /// exists, so it reveals neither which addresses are watched nor how many personas there
    /// are. Vault Safes are inserted like any other entry, placed last so they are the entries
    /// kept when the rest do not fit. Entries that are not a chain id and an address are ignored.
    pub fn update_filter(
        &self,
        install_salt: Vec<u8>,
        filter: Vec<u8>,
        previous_inserts: Vec<u8>,
        own: Vec<FilterEntry>,
    ) -> Result<FilterUpdate, KeyError> {
        self.with(|session| {
            let updated =
                session.update_filter(&install_salt, &filter, &previous_inserts, &entries(&own))?;
            Ok(FilterUpdate {
                filter: updated.filter,
                inserts: updated.inserts,
            })
        })
    }

    /// The EIP-55 address at `m/44'/60'/0'/0/account_index` of the persona this slot derives
    /// from its own entropy. The real slot gets the decoy wallet's address; the decoy slot runs
    /// the same code and gets one nothing uses, so the answer and its cost look alike in both.
    pub fn decoy_address(&self, account_index: u32) -> Result<String, KeyError> {
        self.with(|session| session.decoy_address(account_index))
    }
}
