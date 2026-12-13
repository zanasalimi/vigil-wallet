//! What an open persona does with the install's alert state: its share of the union filter and
//! the address of its own decoy.

use super::filter::{self, FilterEntry, FilterUpdate};
use super::{KeyError, Session};

impl Session {
    /// Replaces this slot's inserts in the install's union filter with its current exposure,
    /// padded to the fixed count. `previous` is the list this slot got from its last update, or
    /// empty if it has never updated; see [`filter::rebuild`].
    ///
    /// The result is the same size and fill whatever `own` holds, so the filter shows neither
    /// how much one persona uses nor whether a second persona exists.
    ///
    /// # Errors
    ///
    /// `Corrupted` when the salt, filter or previous list has the wrong size.
    pub fn update_filter(
        &self,
        install_salt: &[u8],
        filter: &[u8],
        previous: &[u8],
        own: &[FilterEntry],
    ) -> Result<FilterUpdate, KeyError> {
        filter::rebuild(install_salt, filter, previous, &self.contents.entropy, own)
    }

    /// The EIP-55 address at `m/44'/60'/0'/0/index` of the persona this slot derives by HKDF
    /// from its own entropy. In the real slot that is the decoy wallet; in the decoy slot it is
    /// a further derivation that nothing else uses, so the answer has the same shape and costs
    /// the same in both and the code never asks which slot it runs in.
    ///
    /// # Errors
    ///
    /// `IndexOutOfRange` for an index of 2^31 or more.
    pub fn decoy_address(&self, index: u32) -> Result<String, KeyError> {
        let decoy = self.entropy()?.decoy().map_err(|_| KeyError::Internal)?;
        let address = decoy
            .wallet()
            .address(index)
            .map_err(|_| KeyError::IndexOutOfRange)?;
        Ok(address.to_checksum(None))
    }
}
