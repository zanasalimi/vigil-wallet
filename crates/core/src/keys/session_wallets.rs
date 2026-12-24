//! The wallet list's key-backed half: what this persona's own addresses are and which address
//! each list position stands for. Both do the same work whatever the list holds, so neither
//! the number nor the kinds of wallets show in how long an unlock takes.

use alloy_primitives::Address;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use super::session_guardian::wallet_keys;
use super::slot::{MAX_IMPORTED_KEYS, SecretKey};
use super::{Hardware, KeyError, Session};
use crate::derivation::Wallet;
use crate::pairing::{BookError, GuardianKey, PairingBook, Recovered, RecoveredVault, VaultRole};
use crate::signing::address_of;
use crate::vault::VaultSnapshot;
use crate::wallets::{
    DERIVED_LIMIT, DISCOVERY_SLOTS, MAX_WALLETS, OwnAddresses, Reconciled, WalletEntry,
    WalletError, WalletImported, WalletKind, WalletList, WalletName, WalletReconciled,
    WalletRemoved, pad_wallet_address,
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

    /// Accounts `0..OWNER_ACCOUNTS`, for matching vault owner records that name an address
    /// rather than an account.
    pub fn owner_account_addresses(&self) -> Result<Vec<Address>, WalletError> {
        let wallet = self.entropy()?.wallet();
        (0..crate::pairing::OWNER_ACCOUNTS)
            .map(|index| derived_address(&wallet, index))
            .collect()
    }

    /// [`PairingBook::recovered`], after checking that an owned vault's owner is the address
    /// of the account it names, so a vault found again is never pinned to an account that
    /// cannot sign for it.
    ///
    /// # Errors
    ///
    /// `Mismatch` when the account does not derive the owner, or cannot be derived; otherwise
    /// what the book decides.
    pub fn recovered(
        &self,
        book: &PairingBook,
        candidates: &[(GuardianKey, Address)],
        vault: &RecoveredVault,
        reads: &VaultSnapshot,
        vouched: bool,
    ) -> Result<Recovered, BookError> {
        if vault.role == VaultRole::Owner && vault.account < crate::pairing::OWNER_ACCOUNTS {
            let owner = self
                .entropy()
                .ok()
                .and_then(|entropy| derived_address(&entropy.wallet(), vault.account).ok());
            if owner != Some(vault.config.owner) {
                return Err(BookError::Mismatch);
            }
        }
        book.recovered(candidates, vault, reads, vouched)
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
        let imports = import_addresses_with(&self.contents.imported, address_of)?;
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
                        WalletKind::Imported { slot } => imports
                            .get(usize::from(slot))
                            .copied()
                            .flatten()
                            .ok_or(WalletError::Unreadable)?,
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

fn derived_address(wallet: &Wallet, index: u32) -> Result<Address, WalletError> {
    wallet
        .address(index)
        .map_err(|_| WalletError::Key(KeyError::Internal))
}

/// Stands in for an empty import slot, so every slot costs the same work.
const FILLER_KEY: [u8; 32] = [0x01; 32];

/// The address of the key in every import slot, `None` for an empty one. Works out an address
/// for every slot, the filler key standing in for an empty one, so the time an unlock takes
/// does not tell how many keys it holds.
fn import_addresses_with(
    imported: &[Option<SecretKey>; MAX_IMPORTED_KEYS],
    mut address: impl FnMut(&[u8; 32]) -> Result<Address, KeyError>,
) -> Result<[Option<Address>; MAX_IMPORTED_KEYS], KeyError> {
    let mut out = [None; MAX_IMPORTED_KEYS];
    for (slot, held) in out.iter_mut().zip(imported) {
        let found = address(held.as_deref().unwrap_or(&FILLER_KEY))?;
        *slot = held.as_ref().map(|_| found);
    }
    Ok(out)
}

fn parse_key(key: &[u8]) -> Result<SecretKey, WalletError> {
    let key: [u8; 32] = key.try_into().map_err(|_| WalletError::InvalidKey)?;
    Ok(Zeroizing::new(key))
}

impl Session {
    /// The list a persona starts with at its first open: the backup's list when `restored`
    /// decodes and its addresses are this persona's, else "Main" at the first account, with
    /// discovery pending unless the persona was made by sealing the other slot. Reconciled
    /// either way.
    pub fn wallet_list_create(
        &self,
        book: &PairingBook,
        restored: Option<&[u8]>,
    ) -> Result<WalletReconciled, WalletError> {
        let from_file = restored
            .and_then(|bytes| WalletList::decode(bytes).ok())
            .filter(|list| self.wallet_addresses(list).is_ok())
            .map(|list| list.mark_backed_up());
        let list = match from_file {
            Some(list) => list,
            None => {
                let first = self.first_wallet_index();
                let address = derived_address(&self.entropy()?.wallet(), first)?;
                let list = WalletList::first(first, address, self.reserves_account_zero());
                if self.contents.no_discovery {
                    list.discovered()
                } else {
                    list
                }
            }
        };
        self.wallet_list_reconcile(&list, book)
    }

    /// The list to sign with while the stored one cannot be read: "Main" at the first account
    /// alone, with no imports and no discovery, under an id no stored list uses, so nothing
    /// the unreadable list might have held or named can sign until it is restored.
    pub fn wallet_list_fallback(&self) -> Result<WalletList, WalletError> {
        let first = self.first_wallet_index();
        let address = derived_address(&self.entropy()?.wallet(), first)?;
        Ok(WalletList::fallback(
            first,
            address,
            self.reserves_account_zero(),
        ))
    }

    /// Run at every unlock. Drops account 0 once it is reserved for guarding, then lists the
    /// owner accounts of `book` and the import slots that hold a key but have no entry, in
    /// that order, as long as there is room. Deletes nothing else, never changes a kind and
    /// never lowers `next_index`.
    pub fn wallet_list_reconcile(
        &self,
        list: &WalletList,
        book: &PairingBook,
    ) -> Result<WalletReconciled, WalletError> {
        let wallet = self.entropy()?.wallet();
        let reserving = self.reserves_account_zero();
        let mut changes = Vec::new();
        let mut next = list.with_reserve_seen(reserving);
        if reserving {
            let zero = next
                .view()
                .entries
                .into_iter()
                .find(|entry| entry.kind == WalletKind::Derived { index: 0 });
            if let Some(zero) = zero {
                let mut dropped = next.without(zero.id);
                // A list always keeps a derived wallet, so the next account takes account 0's
                // place. With every account used there is none to take; account 0 then stays
                // listed, and the list refuses to sign with it while it is reserved.
                let kept = dropped
                    .view()
                    .entries
                    .iter()
                    .any(|entry| matches!(entry.kind, WalletKind::Derived { .. }));
                let index = dropped.view().next_index.max(1);
                if !kept && index < DERIVED_LIMIT {
                    let name = WalletName::default_for(&WalletKind::Derived { index }, &dropped);
                    dropped = dropped
                        .push(
                            WalletKind::Derived { index },
                            name,
                            derived_address(&wallet, index)?,
                        )?
                        .0;
                }
                if kept || index < DERIVED_LIMIT {
                    next = dropped;
                    changes.push(Reconciled::BecameGuardian {
                        id: zero.id,
                        name: zero.name,
                    });
                }
            }
        }
        for index in book.owner_indices() {
            if index >= DERIVED_LIMIT
                || (index == 0 && reserving)
                || next.derived_index_listed(index)
            {
                continue;
            }
            let kind = WalletKind::Derived { index };
            let name = WalletName::default_for(&kind, &next);
            match next.push(kind, name, derived_address(&wallet, index)?) {
                Ok((listed, entry)) => {
                    next = listed;
                    changes.push(Reconciled::OwnerListed {
                        id: entry.id,
                        index,
                    });
                }
                Err(_) => changes.push(Reconciled::Unlisted { kind }),
            }
        }
        let mut unlisted = 0u8;
        let imports = import_addresses_with(&self.contents.imported, address_of)?;
        for (slot, address) in (0u8..).zip(imports) {
            let Some(address) = address else { continue };
            if next.import_slot_listed(slot) {
                continue;
            }
            let kind = WalletKind::Imported { slot };
            let name = WalletName::for_reconciled_import(&next);
            match next.push(kind, name, address) {
                Ok((listed, entry)) => {
                    next = listed;
                    changes.push(Reconciled::ImportListed { id: entry.id, slot });
                }
                Err(_) => {
                    unlisted = unlisted.saturating_add(1);
                    changes.push(Reconciled::Unlisted { kind });
                }
            }
        }
        Ok(WalletReconciled {
            list: next,
            changes,
            unlisted,
        })
    }

    /// A new derived wallet at the next index, which is never handed out twice.
    ///
    /// # Errors
    ///
    /// `Full`, `KeysExhausted` once index 63 was used, `Name` for a name that does not parse
    /// or is taken.
    pub fn wallet_add_derived(
        &self,
        list: &WalletList,
        name: &str,
    ) -> Result<(WalletList, WalletEntry), WalletError> {
        let view = list.view();
        if view.full {
            return Err(WalletError::Full);
        }
        let index = view.next_index.max(self.first_wallet_index());
        if index >= DERIVED_LIMIT {
            return Err(WalletError::KeysExhausted);
        }
        let name = WalletName::parse(name)?;
        let address = derived_address(&self.entropy()?.wallet(), index)?;
        list.push(WalletKind::Derived { index }, name, address)
    }

    /// A watch-only entry for any address that is not this persona's own. The other persona's
    /// addresses are never consulted, so watching one is accepted like any other address.
    ///
    /// # Errors
    ///
    /// `Full`, `OwnAddress`, `AddressTaken`, `Name`; `Key(Internal)` for the zero address,
    /// which the app never sends.
    pub fn wallet_add_watch(
        &self,
        list: &WalletList,
        address: Address,
        name: &str,
    ) -> Result<(WalletList, WalletEntry), WalletError> {
        if list.view().full {
            return Err(WalletError::Full);
        }
        if address == Address::ZERO {
            return Err(WalletError::Key(KeyError::Internal));
        }
        if self.own_addresses()?.contains(&address) {
            return Err(WalletError::OwnAddress);
        }
        let name = WalletName::parse(name)?;
        list.push(WalletKind::Watch, name, address)
    }

    /// The address `key` signs from, once it is known to be importable. Changes nothing.
    ///
    /// # Errors
    ///
    /// `InvalidKey` for anything but a valid secp256k1 scalar; `Full` when the list or every
    /// import slot is taken; `KeyHeld` for a key this persona already holds, as a derived
    /// account, a guardian key or an import, with one answer for all of them; `WatchExists`
    /// when a watch entry has its address.
    pub fn wallet_import_preview(
        &self,
        list: &WalletList,
        key: &[u8],
    ) -> Result<Address, WalletError> {
        let key = parse_key(key)?;
        let address = address_of(&key).map_err(|_| WalletError::InvalidKey)?;
        if list.view().full || self.free_import_slot().is_none() {
            return Err(WalletError::Full);
        }
        let imported = self
            .contents
            .imported
            .iter()
            .flatten()
            .fold(false, |found, existing| {
                found | bool::from(existing.as_slice().ct_eq(key.as_slice()))
            });
        if self.holds_key(&key)? | imported {
            return Err(WalletError::KeyHeld);
        }
        if list
            .view()
            .entries
            .iter()
            .any(|entry| entry.kind == WalletKind::Watch && entry.address == address)
        {
            return Err(WalletError::WatchExists);
        }
        Ok(address)
    }

    /// The key into the lowest free import slot and its entry into the list, in one call;
    /// native stores the slot blob and the list in one write. Nothing changes on error.
    pub fn wallet_import(
        &mut self,
        list: &WalletList,
        key: &[u8],
        name: &str,
    ) -> Result<WalletImported, WalletError> {
        let address = self.wallet_import_preview(list, key)?;
        let name = WalletName::parse(name)?;
        let slot = self.free_import_slot().ok_or(WalletError::Full)?;
        let slot_id = u8::try_from(slot).map_err(|_| WalletError::Key(KeyError::Internal))?;
        let (next, entry) = list.push(WalletKind::Imported { slot: slot_id }, name, address)?;
        let key = parse_key(key)?;
        let target = self
            .contents
            .imported
            .get_mut(slot)
            .ok_or(WalletError::Full)?;
        *target = Some(key);
        match self.seal() {
            Ok(slot_blob) => Ok(WalletImported {
                list: next,
                entry,
                slot_blob,
            }),
            Err(error) => {
                // The caller stores nothing on error, so the open session must not keep the
                // key either.
                if let Some(target) = self.contents.imported.get_mut(slot) {
                    *target = None;
                }
                Err(error.into())
            }
        }
    }

    /// Removes entry `id`, then reconciles. An imported wallet needs the password, a counted
    /// attempt, and its key is deleted from the slot; a derived or watch entry needs none.
    ///
    /// # Errors
    ///
    /// `UnknownWallet`, `OwnsVault`, `LastDerived` before any password attempt;
    /// `Key(WrongPin)` for a wrong or missing password on an import.
    pub fn wallet_remove(
        &mut self,
        list: &WalletList,
        book: &PairingBook,
        id: crate::wallets::WalletId,
        password: Option<&[u8]>,
        hardware: &dyn Hardware,
    ) -> Result<WalletRemoved, WalletError> {
        let kind = list.entry(id)?.kind;
        let next = list.remove(id, book)?;
        let slot_blob = match kind {
            WalletKind::Imported { slot } => {
                let password = password.ok_or(WalletError::Key(KeyError::WrongPin))?;
                self.check_password(password, hardware)?;
                let held = self
                    .contents
                    .imported
                    .get_mut(usize::from(slot))
                    .ok_or(WalletError::Unreadable)?;
                if held.take().is_none() {
                    return Err(WalletError::Unreadable);
                }
                Some(self.seal()?)
            }
            WalletKind::Derived { .. } | WalletKind::Watch => None,
        };
        Ok(WalletRemoved {
            reconciled: self.wallet_list_reconcile(&next, book)?,
            slot_blob,
        })
    }

    /// The 16 accounts from the first one this persona may use, for the first-open discovery.
    pub fn wallet_discovery_addresses(
        &self,
        _list: &WalletList,
    ) -> Result<[Address; DISCOVERY_SLOTS], WalletError> {
        let wallet = self.entropy()?.wallet();
        let first = self.first_wallet_index();
        let mut out = [Address::ZERO; DISCOVERY_SLOTS];
        for (offset, slot) in (0u32..).zip(out.iter_mut()) {
            *slot = derived_address(&wallet, first.saturating_add(offset))?;
        }
        Ok(out)
    }

    /// Lists the accounts the chain showed activity for, in index order up to the limit, and
    /// ends discovery. Runs once per persona. The book's owner accounts are already listed
    /// by reconcile, so the book is not consulted here.
    ///
    /// # Errors
    ///
    /// `DiscoveryDone` once it has run.
    pub fn wallet_discover(
        &self,
        list: &WalletList,
        _book: &PairingBook,
        activity: &[bool; DISCOVERY_SLOTS],
    ) -> Result<(WalletList, Vec<WalletEntry>), WalletError> {
        if !list.view().discovery_pending {
            return Err(WalletError::DiscoveryDone);
        }
        let addresses = self.wallet_discovery_addresses(list)?;
        let first = self.first_wallet_index();
        // An account handed out before discovery ran, then removed, stays unused.
        let used = list.view().next_index;
        let mut next = list.clone();
        let mut added = Vec::new();
        for ((offset, active), address) in (0u32..).zip(activity).zip(addresses) {
            let index = first.saturating_add(offset);
            if !*active || index < used || next.view().full {
                continue;
            }
            let kind = WalletKind::Derived { index };
            let name = WalletName::default_for(&kind, &next);
            let (listed, entry) = next.push(kind, name, address)?;
            next = listed;
            added.push(entry);
        }
        Ok((next.discovered(), added))
    }

    /// Lists owner account `index` of a recovered vault if it is not listed yet. The index may
    /// lie below `next_index`, because the vault already names that account.
    ///
    /// # Errors
    ///
    /// `Full` without room, `AccountReserved` for account 0 while it is reserved,
    /// `Key(IndexOutOfRange)` from 64 on.
    pub fn wallet_list_add_owner(
        &self,
        list: &WalletList,
        index: u32,
    ) -> Result<(WalletList, Option<WalletEntry>), WalletError> {
        if index >= DERIVED_LIMIT {
            return Err(WalletError::Key(KeyError::IndexOutOfRange));
        }
        if index == 0 && self.reserves_account_zero() {
            return Err(WalletError::AccountReserved);
        }
        if list.derived_index_listed(index) {
            return Ok((list.clone(), None));
        }
        let kind = WalletKind::Derived { index };
        let name = WalletName::default_for(&kind, list);
        let address = derived_address(&self.entropy()?.wallet(), index)?;
        let (next, entry) = list.push(kind, name, address)?;
        Ok((next, Some(entry)))
    }

    fn free_import_slot(&self) -> Option<usize> {
        self.contents
            .imported
            .iter()
            .take(MAX_IMPORTED_KEYS)
            .position(Option::is_none)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_import_slot_costs_one_address_whether_or_not_it_holds_a_key() {
        let mut slots: [Option<SecretKey>; MAX_IMPORTED_KEYS] = Default::default();
        let mut counted = Vec::new();
        for held in [0usize, 3, MAX_IMPORTED_KEYS] {
            for slot in slots.iter_mut().take(held) {
                *slot = Some(Zeroizing::new([0x31; 32]));
            }
            let mut calls = 0;
            let found = import_addresses_with(&slots, |key| {
                calls += 1;
                address_of(key)
            })
            .unwrap();
            assert_eq!(found.iter().filter(|a| a.is_some()).count(), held);
            counted.push(calls);
        }
        assert_eq!(counted, [MAX_IMPORTED_KEYS; 3]);
        assert_eq!(
            import_addresses_with(&slots, address_of).unwrap()[0],
            Some(address_of(&[0x31; 32]).unwrap())
        );
    }
}
