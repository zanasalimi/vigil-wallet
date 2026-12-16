//! The list's pure transitions. Each returns a new list and leaves `self` as it was on error.
//! None lowers `next_index` or `next_id`, changes an entry's kind, index, slot, address or id,
//! or reorders entries.

use alloy_primitives::{Address, keccak256};

use super::name::NameProblem;
use super::{
    DERIVED_LIMIT, MAX_WALLETS, PAD_DOMAIN, WalletEntry, WalletError, WalletId, WalletKind,
    WalletList, WalletListView, WalletName, codec,
};
use crate::pairing::PairingBook;
use crate::policy::Signer;

/// The address that stands in for an empty position when the app reads balances: the same
/// eight inert addresses on every install, so how many positions are empty never changes what
/// is asked of the network.
#[must_use]
pub fn pad_wallet_address(position: u8) -> Address {
    let mut data = PAD_DOMAIN.to_vec();
    data.push(position);
    Address::from_word(keccak256(data))
}

impl WalletList {
    /// # Errors
    ///
    /// `Unreadable` for anything but the one encoding of a valid list.
    pub fn decode(bytes: &[u8]) -> Result<Self, WalletError> {
        codec::decode(bytes)
    }

    /// Exactly [`super::LIST_LEN`] bytes.
    #[must_use]
    pub fn encode(&self) -> Vec<u8> {
        codec::encode(self)
    }

    #[must_use]
    pub fn view(&self) -> WalletListView {
        let entries: Vec<WalletEntry> = self.occupied().cloned().collect();
        WalletListView {
            full: entries.len() == MAX_WALLETS,
            entries,
            first_index: u32::from(self.reserve_seen),
            next_index: self.next_index,
            keys_exhausted: self.next_index == DERIVED_LIMIT,
            discovery_pending: self.discovery_pending,
            backup_stale: self.backup_stale,
        }
    }

    /// # Errors
    ///
    /// `UnknownWallet` when no entry has `id`.
    pub fn entry(&self, id: WalletId) -> Result<&WalletEntry, WalletError> {
        self.occupied()
            .find(|entry| entry.id == id)
            .ok_or(WalletError::UnknownWallet)
    }

    /// The key that signs for `id`: the only way a [`Signer`] is made from app input.
    ///
    /// # Errors
    ///
    /// `UnknownWallet` for an id not in the list, `NotSigning` for a watch entry,
    /// `AccountReserved` for account 0 while it is reserved for guarding.
    pub fn signer(&self, id: WalletId) -> Result<Signer, WalletError> {
        match self.entry(id)?.kind {
            WalletKind::Watch => Err(WalletError::NotSigning),
            WalletKind::Derived { index: 0 } if self.reserve_seen => {
                Err(WalletError::AccountReserved)
            }
            WalletKind::Derived { index } => Ok(Signer::Derived { index }),
            WalletKind::Imported { slot } => Ok(Signer::Imported { slot }),
        }
    }

    /// # Errors
    ///
    /// `UnknownWallet`, or `Name` when the name does not parse or another entry has it.
    pub fn rename(&self, id: WalletId, name: &str) -> Result<Self, WalletError> {
        let name = WalletName::parse(name)?;
        self.entry(id)?;
        let folded = name.folded();
        if self
            .occupied()
            .any(|entry| entry.id != id && entry.name.folded() == folded)
        {
            return Err(NameProblem::Taken.into());
        }
        let mut next = self.clone();
        for entry in next.entries.iter_mut().flatten() {
            if entry.id == id {
                entry.name = name.clone();
            }
        }
        next.backup_stale = true;
        Ok(next)
    }

    /// # Errors
    ///
    /// `UnknownWallet`; `OwnsVault` when an owner pairing of `book` is keyed by this derived
    /// index; `LastDerived` when it is the only derived entry. Watch entries are always
    /// removable.
    pub fn remove(&self, id: WalletId, book: &PairingBook) -> Result<Self, WalletError> {
        if let WalletKind::Derived { index } = self.entry(id)?.kind {
            if book.owner_indices().contains(&index) {
                return Err(WalletError::OwnsVault);
            }
            let derived = self
                .occupied()
                .filter(|entry| matches!(entry.kind, WalletKind::Derived { .. }))
                .count();
            if derived == 1 {
                return Err(WalletError::LastDerived);
            }
        }
        let mut kept: Vec<WalletEntry> = self
            .occupied()
            .filter(|entry| entry.id != id)
            .cloned()
            .collect();
        let mut next = self.clone();
        for slot in &mut next.entries {
            *slot = if kept.is_empty() {
                None
            } else {
                Some(kept.remove(0))
            };
        }
        next.backup_stale = true;
        Ok(next)
    }

    /// Clears `backup_stale` once the backup file holds this list.
    #[must_use]
    pub fn mark_backed_up(&self) -> Self {
        let mut next = self.clone();
        next.backup_stale = false;
        next
    }

    pub(super) fn occupied(&self) -> impl Iterator<Item = &WalletEntry> {
        self.entries.iter().flatten()
    }

    /// `"{stem} {n}"` for the smallest `n` from `first` that no entry is called.
    pub(super) fn free_name(&self, stem: &str, first: u32) -> WalletName {
        let taken: Vec<String> = self.occupied().map(|entry| entry.name.folded()).collect();
        // Eight entries take at most eight numbers, so one of the next nine is free.
        let n = (first..)
            .take(MAX_WALLETS + 1)
            .find(|n| !taken.contains(&format!("{stem} {n}").to_lowercase()))
            .unwrap_or(first);
        WalletName::trusted(format!("{stem} {n}"))
    }

    /// The rules no single entry can check: no two entries share a derived index, import
    /// slot, address or name, and at least one derived entry exists.
    pub(super) fn is_consistent(&self) -> bool {
        let entries: Vec<&WalletEntry> = self.occupied().collect();
        let distinct = |key: &dyn Fn(&WalletEntry) -> Option<String>| {
            let mut keys: Vec<String> = entries.iter().filter_map(|e| key(e)).collect();
            let all = keys.len();
            keys.sort_unstable();
            keys.dedup();
            keys.len() == all
        };
        entries
            .iter()
            .any(|entry| matches!(entry.kind, WalletKind::Derived { .. }))
            && distinct(&|e| match e.kind {
                WalletKind::Derived { index } => Some(index.to_string()),
                _ => None,
            })
            && distinct(&|e| match e.kind {
                WalletKind::Imported { slot } => Some(slot.to_string()),
                _ => None,
            })
            && distinct(&|e| Some(e.address.to_string()))
            && distinct(&|e| Some(e.name.folded()))
    }
}
