//! The wallet list across the boundary. The list travels as its fixed-size bytes, which only
//! native code stores; every call decodes them again and returns new bytes to store. Private
//! keys enter only through `wallet_import_preview` and `wallet_import`, called by the native
//! key window, and nothing returned here holds key material.

use std::sync::Arc;

use alloy_primitives::Address;
use vigil_core::pairing::PairingBook;
use vigil_core::wallets as core;
use zeroize::Zeroizing;

use super::hardware::{HardwareBinding, Native};
use super::session::Session;
use crate::guard::guarded;
use crate::policy::{ReasonCode, SignError, parse_address};

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum WalletKind {
    Derived { index: u32 },
    Imported { slot: u8 },
    Watch,
}

impl From<core::WalletKind> for WalletKind {
    fn from(kind: core::WalletKind) -> Self {
        match kind {
            core::WalletKind::Derived { index } => Self::Derived { index },
            core::WalletKind::Imported { slot } => Self::Imported { slot },
            core::WalletKind::Watch => Self::Watch,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WalletEntry {
    pub id: u32,
    pub kind: WalletKind,
    pub name: String,
    /// EIP-55.
    pub address: String,
    /// Whether the list makes a signer for it: false for watch entries and for account 0
    /// while it is reserved for guarding.
    pub can_sign: bool,
}

fn entry(list: &core::WalletList, entry: core::WalletEntry) -> WalletEntry {
    WalletEntry {
        id: entry.id.0,
        kind: entry.kind.into(),
        can_sign: list.signer(entry.id).is_ok(),
        name: entry.name.as_str().to_owned(),
        address: entry.address.to_checksum(None),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WalletListView {
    /// Creation order.
    pub entries: Vec<WalletEntry>,
    pub first_index: u32,
    pub next_index: u32,
    pub full: bool,
    pub keys_exhausted: bool,
    pub discovery_pending: bool,
    pub backup_stale: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum Reconciled {
    ImportListed { id: u32, slot: u8 },
    OwnerListed { id: u32, index: u32 },
    BecameGuardian { id: u32, name: String },
    Unlisted { kind: WalletKind },
}

impl From<core::Reconciled> for Reconciled {
    fn from(change: core::Reconciled) -> Self {
        match change {
            core::Reconciled::ImportListed { id, slot } => Self::ImportListed { id: id.0, slot },
            core::Reconciled::OwnerListed { id, index } => Self::OwnerListed { id: id.0, index },
            core::Reconciled::BecameGuardian { id, name } => Self::BecameGuardian {
                id: id.0,
                name: name.as_str().to_owned(),
            },
            core::Reconciled::Unlisted { kind } => Self::Unlisted { kind: kind.into() },
        }
    }
}

/// A list to store and the entry the call added.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WalletChange {
    pub list: Vec<u8>,
    pub entry: WalletEntry,
}

/// A list to store and the entries the call added, if any.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WalletChangeSet {
    pub list: Vec<u8>,
    pub added: Vec<WalletEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WalletReconciled {
    pub list: Vec<u8>,
    pub changes: Vec<Reconciled>,
    /// Import slots that hold a key but have no entry.
    pub unlisted: u8,
}

impl From<core::WalletReconciled> for WalletReconciled {
    fn from(reconciled: core::WalletReconciled) -> Self {
        Self {
            list: reconciled.list.encode(),
            changes: reconciled.changes.into_iter().map(Into::into).collect(),
            unlisted: reconciled.unlisted,
        }
    }
}

/// Native stores `slot_blob` and `list` in one write.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WalletImported {
    pub list: Vec<u8>,
    pub entry: WalletEntry,
    pub slot_blob: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WalletRemoved {
    pub reconciled: WalletReconciled,
    /// Set when an imported key was deleted; stored with the list in one write.
    pub slot_blob: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum WalletError {
    #[error("the wallet list cannot be read")]
    Unreadable,
    #[error("the wallet list is full")]
    Full,
    #[error("every account this phone can use is taken")]
    KeysExhausted,
    #[error("the name is empty")]
    NameEmpty,
    #[error("the name is too long")]
    NameTooLong,
    #[error("the name looks like an address")]
    NameAddressLike,
    #[error("another wallet has that name")]
    NameTaken,
    #[error("that address is already listed")]
    AddressTaken,
    #[error("that address is one of this wallet's own")]
    OwnAddress,
    #[error("no wallet has that id")]
    UnknownWallet,
    #[error("a watch-only wallet cannot sign")]
    NotSigning,
    #[error("account 0 is reserved for guarding")]
    AccountReserved,
    #[error("the wallet owns a vault")]
    OwnsVault,
    #[error("the last wallet from the recovery phrase stays")]
    LastDerived,
    #[error("that is not a valid private key")]
    InvalidKey,
    #[error("that key is already held")]
    KeyHeld,
    #[error("that address is watched")]
    WatchExists,
    #[error("discovery has already run")]
    DiscoveryDone,
    #[error("wrong password")]
    WrongPin,
    #[error("the session is locked")]
    Locked,
    #[error("internal error")]
    Internal,
}

impl crate::guard::Internal for WalletError {
    fn internal() -> Self {
        Self::Internal
    }
}

impl From<core::WalletError> for WalletError {
    fn from(error: core::WalletError) -> Self {
        use core::NameProblem;
        match error {
            core::WalletError::Unreadable => Self::Unreadable,
            core::WalletError::Full => Self::Full,
            core::WalletError::KeysExhausted => Self::KeysExhausted,
            core::WalletError::Name(NameProblem::Empty) => Self::NameEmpty,
            core::WalletError::Name(NameProblem::TooLong) => Self::NameTooLong,
            core::WalletError::Name(NameProblem::AddressLike) => Self::NameAddressLike,
            core::WalletError::Name(NameProblem::Taken) => Self::NameTaken,
            core::WalletError::AddressTaken => Self::AddressTaken,
            core::WalletError::OwnAddress => Self::OwnAddress,
            core::WalletError::UnknownWallet => Self::UnknownWallet,
            core::WalletError::NotSigning => Self::NotSigning,
            core::WalletError::AccountReserved => Self::AccountReserved,
            core::WalletError::OwnsVault => Self::OwnsVault,
            core::WalletError::LastDerived => Self::LastDerived,
            core::WalletError::InvalidKey => Self::InvalidKey,
            core::WalletError::KeyHeld => Self::KeyHeld,
            core::WalletError::WatchExists => Self::WatchExists,
            core::WalletError::DiscoveryDone => Self::DiscoveryDone,
            core::WalletError::Key(vigil_core::keys::KeyError::WrongPin) => Self::WrongPin,
            core::WalletError::Key(_) => Self::Internal,
        }
    }
}

/// An address pasted for a watch entry. Mixed case is an EIP-55 checksum and must be right,
/// so a mistyped address is refused; one case throughout carries no checksum.
fn watch_address(text: &str) -> Result<Address, WalletError> {
    let address = parse_address(text).map_err(|_| WalletError::Internal)?;
    let digits = text.get(2..).unwrap_or_default();
    let mixed = digits.bytes().any(|b| b.is_ascii_lowercase())
        && digits.bytes().any(|b| b.is_ascii_uppercase());
    if mixed && address.to_checksum(None) != text {
        return Err(WalletError::Internal);
    }
    Ok(address)
}

fn list(bytes: &[u8]) -> Result<core::WalletList, WalletError> {
    Ok(core::WalletList::decode(bytes)?)
}

fn book(bytes: &[u8]) -> Result<PairingBook, WalletError> {
    PairingBook::decode(bytes).map_err(|_| WalletError::Internal)
}

fn change(list: &core::WalletList, added: core::WalletEntry) -> WalletChange {
    WalletChange {
        list: list.encode(),
        entry: entry(list, added),
    }
}

fn change_set(list: &core::WalletList, added: Vec<core::WalletEntry>) -> WalletChangeSet {
    WalletChangeSet {
        added: added.into_iter().map(|added| entry(list, added)).collect(),
        list: list.encode(),
    }
}

fn addresses(found: &[Address]) -> Vec<String> {
    found
        .iter()
        .map(|address| address.to_checksum(None))
        .collect()
}

/// The signer for wallet `id` of a stored list, and its entry: the only way a request from
/// the app reaches a key.
pub(crate) fn resolve(
    wallets: &[u8],
    id: u32,
) -> Result<(vigil_core::policy::Signer, core::WalletEntry), SignError> {
    let refused = |reason| SignError::Refused {
        reasons: vec![reason],
    };
    // A list that cannot be read lists nothing.
    let list =
        core::WalletList::decode(wallets).map_err(|_| refused(ReasonCode::WalletNotListed))?;
    let id = core::WalletId(id);
    let signer = list.signer(id).map_err(|error| match error {
        core::WalletError::NotSigning => refused(ReasonCode::WatchOnly),
        core::WalletError::AccountReserved => refused(ReasonCode::AccountReserved),
        _ => refused(ReasonCode::WalletNotListed),
    })?;
    let entry = list
        .entry(id)
        .map_err(|_| refused(ReasonCode::WalletNotListed))?
        .clone();
    Ok((signer, entry))
}

/// The derived account of a listed entry that may sign, for the calls that take only derived
/// wallets (vault owner, sweep target).
pub(crate) fn derived_index(wallets: &[u8], id: u32) -> Option<u32> {
    let list = core::WalletList::decode(wallets).ok()?;
    let id = core::WalletId(id);
    match (list.signer(id), list.entry(id).ok()?.kind) {
        (Ok(_), core::WalletKind::Derived { index }) => Some(index),
        _ => None,
    }
}

#[uniffi::export]
pub fn max_wallets() -> u8 {
    u8::try_from(core::MAX_WALLETS).unwrap_or(u8::MAX)
}

#[uniffi::export]
pub fn wallet_list_view(list: Vec<u8>) -> Result<WalletListView, WalletError> {
    guarded(|| {
        let decoded = self::list(&list)?;
        let view = decoded.view();
        Ok(WalletListView {
            entries: view
                .entries
                .into_iter()
                .map(|added| entry(&decoded, added))
                .collect(),
            first_index: view.first_index,
            next_index: view.next_index,
            full: view.full,
            keys_exhausted: view.keys_exhausted,
            discovery_pending: view.discovery_pending,
            backup_stale: view.backup_stale,
        })
    })
}

/// The name as it would be stored, or why it cannot be. `renaming` names the entry being
/// renamed, whose own name is not taken.
#[uniffi::export]
pub fn wallet_name_check(
    list: Vec<u8>,
    name: String,
    renaming: Option<u32>,
) -> Result<String, WalletError> {
    guarded(|| {
        let decoded = self::list(&list)?;
        let parsed = core::WalletName::parse(&name).map_err(core::WalletError::Name)?;
        let folded = parsed.as_str().to_lowercase();
        let taken = decoded.view().entries.iter().any(|other| {
            Some(other.id.0) != renaming && other.name.as_str().to_lowercase() == folded
        });
        if taken {
            return Err(WalletError::NameTaken);
        }
        Ok(parsed.as_str().to_owned())
    })
}

#[uniffi::export]
pub fn wallet_list_rename(list: Vec<u8>, id: u32, name: String) -> Result<Vec<u8>, WalletError> {
    guarded(|| {
        Ok(self::list(&list)?
            .rename(core::WalletId(id), &name)?
            .encode())
    })
}

#[uniffi::export]
pub fn wallet_list_mark_backed_up(list: Vec<u8>) -> Result<Vec<u8>, WalletError> {
    guarded(|| Ok(self::list(&list)?.mark_backed_up().encode()))
}

/// The inert address an empty list position stands for; the same eight on every install.
#[uniffi::export]
pub fn pad_wallet_address(position: u8) -> String {
    core::pad_wallet_address(position).to_checksum(None)
}

impl Session {
    fn wallets<T>(
        &self,
        call: impl FnOnce(&mut vigil_core::keys::Session) -> Result<T, WalletError>,
    ) -> Result<T, WalletError> {
        self.with_open_mut(WalletError::Locked, WalletError::Internal, call)
    }
}

#[uniffi::export]
impl Session {
    /// First open of a persona whose native section has no list: the backup's list when
    /// `restored` decodes and matches this persona's keys, else "Main" with discovery pending;
    /// reconciled either way.
    pub fn wallet_list_create(
        &self,
        book: Vec<u8>,
        restored: Option<Vec<u8>>,
    ) -> Result<WalletReconciled, WalletError> {
        let book = self::book(&book)?;
        self.wallets(|session| {
            Ok(session
                .wallet_list_create(&book, restored.as_deref())?
                .into())
        })
    }

    /// Every unlock; native writes only when the list bytes changed.
    pub fn wallet_list_reconcile(
        &self,
        list: Vec<u8>,
        book: Vec<u8>,
    ) -> Result<WalletReconciled, WalletError> {
        let list = self::list(&list)?;
        let book = self::book(&book)?;
        self.wallets(|session| Ok(session.wallet_list_reconcile(&list, &book)?.into()))
    }

    /// The list to sign with while the stored one is unreadable: one derived wallet at the
    /// first account. Native keeps it in memory and never stores it over the unreadable one.
    pub fn wallet_list_fallback(&self) -> Result<Vec<u8>, WalletError> {
        self.wallets(|session| Ok(session.wallet_list_fallback()?.encode()))
    }

    /// EIP-55 addresses of accounts 0 to 63, the ones that can own a vault. Only for moving
    /// older pairing records that name an owner by address.
    pub fn owner_account_addresses(&self) -> Result<Vec<String>, WalletError> {
        self.wallets(|session| Ok(addresses(&session.owner_account_addresses()?)))
    }

    /// The first account a new wallet may take: 1 while account 0 guards a vault, else 0.
    pub fn first_wallet_index(&self) -> Result<u32, WalletError> {
        self.wallets(|session| Ok(session.first_wallet_index()))
    }

    /// One EIP-55 address per position, always eight; pad addresses for empty positions.
    pub fn wallet_addresses(&self, list: Vec<u8>) -> Result<Vec<String>, WalletError> {
        let list = self::list(&list)?;
        self.wallets(|session| Ok(addresses(&session.wallet_addresses(&list)?)))
    }

    pub fn wallet_add_derived(
        &self,
        list: Vec<u8>,
        name: String,
    ) -> Result<WalletChange, WalletError> {
        let list = self::list(&list)?;
        self.wallets(|session| {
            let (next, added) = session.wallet_add_derived(&list, &name)?;
            Ok(change(&next, added))
        })
    }

    pub fn wallet_add_watch(
        &self,
        list: Vec<u8>,
        address: String,
        name: String,
    ) -> Result<WalletChange, WalletError> {
        let list = self::list(&list)?;
        let address = watch_address(&address)?;
        self.wallets(|session| {
            let (next, added) = session.wallet_add_watch(&list, address, &name)?;
            Ok(change(&next, added))
        })
    }

    /// The EIP-55 address of `private_key` for the confirm view; changes nothing.
    pub fn wallet_import_preview(
        &self,
        list: Vec<u8>,
        private_key: Vec<u8>,
    ) -> Result<String, WalletError> {
        let private_key = Zeroizing::new(private_key);
        let list = self::list(&list)?;
        self.wallets(|session| {
            Ok(session
                .wallet_import_preview(&list, &private_key)?
                .to_checksum(None))
        })
    }

    /// The key into a free import slot and its entry into the list; native stores
    /// `slot_blob` and `list` in one write.
    pub fn wallet_import(
        &self,
        list: Vec<u8>,
        private_key: Vec<u8>,
        name: String,
    ) -> Result<WalletImported, WalletError> {
        let private_key = Zeroizing::new(private_key);
        let list = self::list(&list)?;
        self.wallets(|session| {
            let imported = session.wallet_import(&list, &private_key, &name)?;
            Ok(WalletImported {
                entry: entry(&imported.list, imported.entry),
                list: imported.list.encode(),
                slot_blob: imported.slot_blob,
            })
        })
    }

    /// Removes the entry and reconciles. An imported wallet needs the password (a counted
    /// attempt) and its key is deleted.
    pub fn wallet_remove(
        &self,
        list: Vec<u8>,
        book: Vec<u8>,
        id: u32,
        password: Option<Vec<u8>>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<WalletRemoved, WalletError> {
        let password = password.map(Zeroizing::new);
        let list = self::list(&list)?;
        let book = self::book(&book)?;
        self.wallets(|session| {
            let removed = session.wallet_remove(
                &list,
                &book,
                core::WalletId(id),
                password.as_ref().map(|password| password.as_slice()),
                &Native(hardware),
            )?;
            Ok(WalletRemoved {
                reconciled: removed.reconciled.into(),
                slot_blob: removed.slot_blob,
            })
        })
    }

    /// The 16 accounts the first-open discovery reads, always 16.
    pub fn wallet_discovery_addresses(&self, list: Vec<u8>) -> Result<Vec<String>, WalletError> {
        let list = self::list(&list)?;
        self.wallets(|session| Ok(addresses(&session.wallet_discovery_addresses(&list)?)))
    }

    /// `activity` holds one flag per discovery address; any other length is `Internal`.
    pub fn wallet_discover(
        &self,
        list: Vec<u8>,
        book: Vec<u8>,
        activity: Vec<bool>,
    ) -> Result<WalletChangeSet, WalletError> {
        let list = self::list(&list)?;
        let book = self::book(&book)?;
        let activity: [bool; core::DISCOVERY_SLOTS] = activity
            .as_slice()
            .try_into()
            .map_err(|_| WalletError::Internal)?;
        self.wallets(|session| {
            let (next, added) = session.wallet_discover(&list, &book, &activity)?;
            Ok(change_set(&next, added))
        })
    }

    /// Lists owner account `index` of a recovered vault if it is missing; `added` is empty
    /// when it was listed already.
    pub fn wallet_list_add_owner(
        &self,
        list: Vec<u8>,
        index: u32,
    ) -> Result<WalletChangeSet, WalletError> {
        let list = self::list(&list)?;
        self.wallets(|session| {
            let (next, added) = session.wallet_list_add_owner(&list, index)?;
            Ok(change_set(&next, added.into_iter().collect()))
        })
    }
}
