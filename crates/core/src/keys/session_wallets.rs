//! The wallet list's key-backed half: what this persona's own addresses are and which address
//! each list position stands for. Both do the same work whatever the list holds, so neither
//! the number nor the kinds of wallets show in how long an unlock takes.

use alloy_primitives::Address;

use super::session_guardian::wallet_keys;
use super::{KeyError, Session};
use crate::signing::address_of;
use crate::wallets::{
    DERIVED_LIMIT, MAX_WALLETS, OwnAddresses, WalletError, WalletKind, WalletList,
    pad_wallet_address,
};

/// The index a position derives when it needs no derived key, so every position costs one
/// derivation.
const FILLER_INDEX: u32 = DERIVED_LIMIT - 1;

impl Session {
    /// Derived accounts 0 to 63, guardian keys 0 to 63 and the imported keys. Always derives
    /// all of them.
    pub fn own_addresses(&self) -> Result<OwnAddresses, KeyError> {
        let mut keys = wallet_keys(&self.entropy()?)?;
        keys.extend(self.guardian()?.keys()?);
        let mut addresses = keys
            .iter()
            .map(|key| address_of(key))
            .collect::<Result<Vec<Address>, KeyError>>()?;
        for key in self.contents.imported.iter().flatten() {
            addresses.push(address_of(key)?);
        }
        Ok(OwnAddresses::new(addresses))
    }

    /// 1 while account 0 is reserved for guarding, else 0.
    pub fn first_wallet_index(&self) -> u32 {
        u32::from(self.reserves_account_zero())
    }

    /// One address per list position, the pad address for an empty one.
    ///
    /// # Errors
    ///
    /// `Unreadable` when a stored address is not the address of its key or an imported entry
    /// names an empty import slot.
    pub fn wallet_addresses(
        &self,
        list: &WalletList,
    ) -> Result<[Address; MAX_WALLETS], WalletError> {
        let wallet = self.entropy()?.wallet();
        let entries = list.view().entries;
        let mut out = [Address::ZERO; MAX_WALLETS];
        for (position, slot) in (0u8..).zip(out.iter_mut()) {
            let entry = entries.get(usize::from(position));
            let index = match entry.map(|e| e.kind) {
                Some(WalletKind::Derived { index }) => index,
                _ => FILLER_INDEX,
            };
            let derived = wallet
                .address(index)
                .map_err(|_| WalletError::Key(KeyError::Internal))?;
            *slot = match entry {
                None => pad_wallet_address(position),
                Some(entry) => {
                    let expected = match entry.kind {
                        WalletKind::Derived { .. } => derived,
                        WalletKind::Imported { slot } => {
                            let key = self
                                .contents
                                .imported
                                .get(usize::from(slot))
                                .and_then(Option::as_ref)
                                .ok_or(WalletError::Unreadable)?;
                            address_of(key)?
                        }
                        WalletKind::Watch => entry.address,
                    };
                    if expected != entry.address {
                        return Err(WalletError::Unreadable);
                    }
                    entry.address
                }
            };
        }
        Ok(out)
    }
}
