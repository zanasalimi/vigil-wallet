//! The persona's wallet list: which derived accounts, imported keys and watched addresses it
//! shows, under which names, and in which order. The list is the signing allow-list: a signer
//! is made from app input only through [`WalletList::signer`].
//!
//! The list is stored in a fixed-size encoding inside the persona's sealed store and the
//! backup file, so its length never says how many wallets a persona has. Unused bytes are
//! zero and the decoder accepts exactly one encoding of each list, so any byte that a bug or
//! a bit flip changes makes the list unreadable rather than a different list.

mod codec;
mod list;
mod name;

use alloy_primitives::Address;

use crate::keys::KeyError;

pub use list::pad_wallet_address;
pub use name::{NameProblem, WalletName};

pub const MAX_WALLETS: usize = 8;
/// Derived accounts `m/44'/60'/0'/0/0..=63`; an index is never handed out twice.
pub const DERIVED_LIMIT: u32 = crate::pairing::OWNER_ACCOUNTS;
/// Counted as owner names are: characters that are not combining marks.
pub const NAME_MAX_CHARS: usize = 24;
/// UTF-8 bytes after normalisation.
pub const NAME_MAX_BYTES: usize = 96;
pub const LIST_VERSION: u8 = 1;
pub const LIST_LEN: usize = HEADER_LEN + MAX_WALLETS * ENTRY_LEN;
pub const DISCOVERY_SLOTS: usize = 16;
const HEADER_LEN: usize = 16;
const ENTRY_LEN: usize = 128;
const MAGIC: &[u8; 4] = b"VGWL";
const PAD_DOMAIN: &[u8] = b"vigil-pad-wallet-v1";

/// A wallet's creation serial. Never reused, and never a position, index or address, so a
/// session, selection or queued request that names a removed wallet cannot reach a later one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct WalletId(pub u32);

/// The id of the one entry of the list that stands in while the stored one cannot be read. No
/// stored list reaches it: [`WalletList`] runs out of ids before handing it out, so whatever
/// named a wallet of the unreadable list finds nothing in the stand-in.
const FALLBACK_ID: WalletId = WalletId(u32::MAX);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WalletKind {
    Derived { index: u32 },
    Imported { slot: u8 },
    Watch,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalletEntry {
    pub id: WalletId,
    pub kind: WalletKind,
    pub name: WalletName,
    pub address: Address,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalletList {
    reserve_seen: bool,
    next_index: u32,
    discovery_pending: bool,
    backup_stale: bool,
    next_id: u32,
    /// Occupied entries first, in ascending id; then `None`.
    entries: [Option<WalletEntry>; MAX_WALLETS],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalletListView {
    /// Creation order.
    pub entries: Vec<WalletEntry>,
    /// 0, or 1 when account 0 is reserved for guarding.
    pub first_index: u32,
    pub next_index: u32,
    pub full: bool,
    pub keys_exhausted: bool,
    pub discovery_pending: bool,
    pub backup_stale: bool,
}

/// This persona's own addresses: derived accounts 0 to 63, imported keys and guardian keys 0
/// to 63 (account 0 included when it is reserved). Never the second persona's: a refusal that
/// depended on it would show that the second persona exists.
pub struct OwnAddresses(Vec<Address>);

impl OwnAddresses {
    pub(crate) fn new(addresses: Vec<Address>) -> Self {
        Self(addresses)
    }

    /// Checks every entry without stopping early, so the time taken does not say which key
    /// matched.
    #[must_use]
    pub fn contains(&self, address: &Address) -> bool {
        self.0
            .iter()
            .fold(false, |found, own| found | (own == address))
    }
}

/// A change `wallet_list_reconcile` made, or could not make, for the app to explain.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reconciled {
    /// An import slot that held a key without an entry, listed as "Imported wallet".
    ImportListed { id: WalletId, slot: u8 },
    /// An owner account of the pairing book that was missing from the list.
    OwnerListed { id: WalletId, index: u32 },
    /// Account 0 became the legacy guardian key, so its entry was dropped.
    BecameGuardian { id: WalletId, name: WalletName },
    /// Could not be listed because the list is full; the key and the book are untouched.
    Unlisted { kind: WalletKind },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalletReconciled {
    pub list: WalletList,
    pub changes: Vec<Reconciled>,
    /// Import slots that hold a key but have no entry after the call.
    pub unlisted: u8,
}

/// The key went into `slot_blob`'s slot and its entry into `list`; native stores both in one
/// write.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalletImported {
    pub list: WalletList,
    pub entry: WalletEntry,
    pub slot_blob: Vec<u8>,
}

/// `slot_blob` is set when an imported key was deleted from the slot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalletRemoved {
    pub reconciled: WalletReconciled,
    pub slot_blob: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum WalletError {
    #[error("the wallet list cannot be read")]
    Unreadable,
    #[error("the wallet list is full")]
    Full,
    #[error("every account of the recovery phrase this phone can use is taken")]
    KeysExhausted,
    #[error("the wallet name cannot be used: {0:?}")]
    Name(NameProblem),
    #[error("that address is already in the wallet list")]
    AddressTaken,
    #[error("that address belongs to this wallet")]
    OwnAddress,
    #[error("no wallet in the list has that id")]
    UnknownWallet,
    #[error("a watch-only wallet cannot sign")]
    NotSigning,
    #[error("account 0 is reserved for guarding")]
    AccountReserved,
    #[error("the wallet owns a vault")]
    OwnsVault,
    #[error("the last wallet from the recovery phrase cannot be removed")]
    LastDerived,
    #[error("that is not a valid private key")]
    InvalidKey,
    #[error("that key is already in this wallet")]
    KeyHeld,
    #[error("that address is already watched")]
    WatchExists,
    #[error("wallet discovery has already run")]
    DiscoveryDone,
    #[error(transparent)]
    Key(KeyError),
}

impl From<NameProblem> for WalletError {
    fn from(problem: NameProblem) -> Self {
        Self::Name(problem)
    }
}

impl From<KeyError> for WalletError {
    fn from(error: KeyError) -> Self {
        Self::Key(error)
    }
}

#[cfg(test)]
mod tests;
