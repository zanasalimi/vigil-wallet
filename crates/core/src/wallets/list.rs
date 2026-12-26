//! The list's pure transitions. Each returns a new list and leaves `self` as it was on error.
//! None lowers `next_index` or `next_id`, changes an entry's kind, index, slot, address or id,
//! or reorders entries.

use alloy_primitives::{Address, keccak256};

use super::name::NameProblem;
use super::{
    DERIVED_LIMIT, FALLBACK_ID, MAX_WALLETS, PAD_DOMAIN, WalletEntry, WalletError, WalletId,
    WalletKind, WalletList, WalletListView, WalletName, codec,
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
        Ok(self.without(id))
    }

    /// Clears `backup_stale` once the backup file holds this list.
    #[must_use]
    pub fn mark_backed_up(&self) -> Self {
        let mut next = self.clone();
        next.backup_stale = false;
        next
    }

    /// A list holding one derived entry "Main" at `index`, waiting for its first discovery.
    pub(crate) fn first(index: u32, address: Address, reserve_seen: bool) -> Self {
        let mut entries: [Option<WalletEntry>; MAX_WALLETS] = Default::default();
        if let Some(slot) = entries.first_mut() {
            *slot = Some(WalletEntry {
                id: WalletId(0),
                kind: WalletKind::Derived { index },
                name: WalletName::trusted("Main".to_owned()),
                address,
            });
        }
        Self {
            reserve_seen,
            next_index: index.saturating_add(1),
            discovery_pending: true,
            backup_stale: false,
            next_id: 1,
            entries,
        }
    }

    /// [`Self::first`] under [`FALLBACK_ID`], with no discovery to run and no id left to hand
    /// out, so it takes no further entry.
    pub(crate) fn fallback(index: u32, address: Address, reserve_seen: bool) -> Self {
        let mut list = Self::first(index, address, reserve_seen).discovered();
        for entry in list.entries.iter_mut().flatten() {
            entry.id = FALLBACK_ID;
        }
        list.next_id = FALLBACK_ID.0;
        list
    }

    /// The list with a new entry after the others. Does not check that `address` belongs to
    /// `kind`; the session functions derive it.
    ///
    /// # Errors
    ///
    /// `Full`, `KeysExhausted` for an account past the limit, `Name(Taken)`, or `AddressTaken`
    /// when an entry already has `address`.
    pub(crate) fn push(
        &self,
        kind: WalletKind,
        name: WalletName,
        address: Address,
    ) -> Result<(Self, WalletEntry), WalletError> {
        let count = self.occupied().count();
        if count >= MAX_WALLETS {
            return Err(WalletError::Full);
        }
        if matches!(kind, WalletKind::Derived { index } if index >= DERIVED_LIMIT) {
            return Err(WalletError::KeysExhausted);
        }
        let folded = name.folded();
        if self.occupied().any(|entry| entry.name.folded() == folded) {
            return Err(NameProblem::Taken.into());
        }
        if self.occupied().any(|entry| entry.address == address) {
            return Err(WalletError::AddressTaken);
        }
        let entry = WalletEntry {
            id: WalletId(self.next_id),
            kind,
            name,
            address,
        };
        let mut next = self.clone();
        // An id is never handed out twice, so a list that has used every u32 takes no more.
        next.next_id = self.next_id.checked_add(1).ok_or(WalletError::Full)?;
        if let WalletKind::Derived { index } = kind {
            next.next_index = next.next_index.max(index.saturating_add(1));
        }
        let slot = next.entries.get_mut(count).ok_or(WalletError::Full)?;
        *slot = Some(entry.clone());
        next.backup_stale = true;
        Ok((next, entry))
    }

    /// The list without entry `id`, others kept in order; no rule is checked.
    pub(crate) fn without(&self, id: WalletId) -> Self {
        let mut kept = self
            .occupied()
            .filter(|entry| entry.id != id)
            .cloned()
            .collect::<Vec<_>>()
            .into_iter();
        let mut next = self.clone();
        for slot in &mut next.entries {
            *slot = kept.next();
        }
        next.backup_stale = true;
        next
    }

    pub(crate) fn with_reserve_seen(&self, reserve_seen: bool) -> Self {
        let mut next = self.clone();
        next.reserve_seen = reserve_seen;
        next
    }

    /// Ends the first-open discovery. `push` has already raised `next_index` past every
    /// account it listed.
    pub(crate) fn discovered(&self) -> Self {
        Self {
            discovery_pending: false,
            ..self.clone()
        }
    }

    pub(crate) fn derived_index_listed(&self, index: u32) -> bool {
        self.occupied()
            .any(|entry| entry.kind == WalletKind::Derived { index })
    }

    pub(crate) fn import_slot_listed(&self, slot: u8) -> bool {
        self.occupied()
            .any(|entry| entry.kind == WalletKind::Imported { slot })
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
