//! The pairing book on the native surface. Native code stores the bytes and is their only
//! writer; every change goes through one of these exports, which decode the book, apply one
//! transition in the core and hand back the new bytes. A refused transition hands back nothing,
//! so the stored book stays as it was.

use std::sync::Arc;

use alloy_primitives::{Address, B256, U256};
use vigil_core::pairing as core;
use vigil_core::pairing::PairingBook;

use super::Session;
use super::pairing::{PairError, PairedRecord};
use crate::frame::{Frame, PairParams};
use crate::guard::{Internal, guarded};
use crate::policy::VaultRole;
use crate::policy::{VaultRef, parse_address, parse_amount};
use crate::vault::{ChainCall, VaultConfig, VaultSnapshot};

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum BookError {
    #[error("the pairing book cannot be read")]
    Unreadable,
    #[error("a value passed in is not in the expected form")]
    Malformed,
    #[error("this wallet owns as many vaults as it can")]
    OwnedFull,
    #[error("this wallet guards as many vaults as it can")]
    GuardingFull,
    #[error("this vault or pairing is already in the book")]
    AlreadyPaired,
    #[error("the other phone holds a key of this wallet")]
    SelfGuarding,
    #[error("this wallet is not paired for that vault")]
    NotPaired,
    #[error("that step does not fit the state of the pairing")]
    WrongState,
    #[error("what the chain or the other phone shows is not what was agreed")]
    Mismatch,
    #[error("every guardian key of this wallet is in use")]
    KeysExhausted,
    #[error("no key of this wallet guards that vault")]
    NoMatchingKey,
    #[error("too many guardian replacements were tried for this step")]
    AttemptsExhausted,
    #[error("internal error")]
    Internal,
}

impl Internal for BookError {
    fn internal() -> Self {
        Self::Internal
    }
}

impl From<core::BookError> for BookError {
    fn from(error: core::BookError) -> Self {
        match error {
            core::BookError::Unreadable => Self::Unreadable,
            core::BookError::OwnedFull => Self::OwnedFull,
            core::BookError::GuardingFull => Self::GuardingFull,
            core::BookError::AlreadyPaired => Self::AlreadyPaired,
            core::BookError::SelfGuarding => Self::SelfGuarding,
            core::BookError::NotPaired => Self::NotPaired,
            core::BookError::WrongState => Self::WrongState,
            core::BookError::Mismatch => Self::Mismatch,
            core::BookError::KeysExhausted => Self::KeysExhausted,
            core::BookError::NoMatchingKey => Self::NoMatchingKey,
            core::BookError::AttemptsExhausted => Self::AttemptsExhausted,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PinState {
    Provisional,
    Checked,
    /// `successor` is the guardian that took over, or the zero address for a forgotten vault.
    Inactive {
        successor: String,
    },
}

impl From<core::PinState> for PinState {
    fn from(state: core::PinState) -> Self {
        match state {
            core::PinState::Provisional => Self::Provisional,
            core::PinState::Checked => Self::Checked,
            core::PinState::Inactive { successor } => Self::Inactive {
                successor: successor.to_string(),
            },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum GuardianKey {
    Legacy,
    Tree { index: u8 },
}

impl From<core::GuardianKey> for GuardianKey {
    fn from(key: core::GuardianKey) -> Self {
        match key {
            core::GuardianKey::Legacy => Self::Legacy,
            core::GuardianKey::Tree { index } => Self::Tree { index },
        }
    }
}

impl From<GuardianKey> for core::GuardianKey {
    fn from(key: GuardianKey) -> Self {
        match key {
            GuardianKey::Legacy => Self::Legacy,
            GuardianKey::Tree { index } => Self::Tree { index },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PairKey {
    Account { index: u32 },
    Guardian { key: GuardianKey, address: String },
}

impl From<core::PairKey> for PairKey {
    fn from(key: core::PairKey) -> Self {
        match key {
            core::PairKey::Account { index } => Self::Account { index },
            core::PairKey::Guardian { key, address } => Self::Guardian {
                key: key.into(),
                address: address.to_string(),
            },
        }
    }
}

impl TryFrom<PairKey> for core::PairKey {
    type Error = BookError;

    fn try_from(key: PairKey) -> Result<Self, BookError> {
        Ok(match key {
            PairKey::Account { index } => Self::Account { index },
            PairKey::Guardian { key, address } => Self::Guardian {
                key: key.into(),
                address: address_of(&address)?,
            },
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultKey {
    pub chain_id: u64,
    /// EIP-55 address of the Safe.
    pub safe: String,
}

impl TryFrom<&VaultKey> for core::VaultKey {
    type Error = BookError;

    fn try_from(key: &VaultKey) -> Result<Self, BookError> {
        Ok(Self {
            chain_id: key.chain_id,
            safe: address_of(&key.safe)?,
        })
    }
}

impl From<core::VaultKey> for VaultKey {
    fn from(key: core::VaultKey) -> Self {
        Self {
            chain_id: key.chain_id,
            safe: key.safe.to_string(),
        }
    }
}

/// One pairing as the book shows it. Public data only; labels and names are untrusted text.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BookPairing {
    /// 32 bytes.
    pub id: Vec<u8>,
    pub role: VaultRole,
    pub key: PairKey,
    pub own: String,
    pub peer: String,
    pub peer_label: String,
    pub owner_name: String,
    pub params: PairParams,
    pub created_at: u64,
    /// Restored from words: nothing that needs the other phone's signature works until the two
    /// phones pair again.
    pub restored: bool,
}

impl From<core::BookPairing> for BookPairing {
    fn from(pairing: core::BookPairing) -> Self {
        Self {
            id: pairing.id.0.to_vec(),
            role: pairing.role.into(),
            key: pairing.key.into(),
            own: pairing.own.to_string(),
            peer: pairing.peer.to_string(),
            peer_label: pairing.peer_label,
            owner_name: pairing.owner_name,
            params: pairing.params.into(),
            created_at: pairing.created_at,
            restored: pairing.restored,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultView {
    pub pairing: Vec<u8>,
    pub role: VaultRole,
    pub state: PinState,
    pub vault: VaultRef,
    /// The vault is guarded with wallet account 0 rather than a guardian key.
    pub legacy_key: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SuccessorView {
    pub vault: VaultKey,
    pub pairing: BookPairing,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BookView {
    pub pairings: Vec<BookPairing>,
    pub vaults: Vec<VaultView>,
    pub successors: Vec<SuccessorView>,
}

impl From<core::BookView> for BookView {
    fn from(view: core::BookView) -> Self {
        Self {
            pairings: view.pairings.into_iter().map(Into::into).collect(),
            vaults: view
                .vaults
                .into_iter()
                .map(|vault| VaultView {
                    pairing: vault.pairing.0.to_vec(),
                    role: vault.role.into(),
                    state: vault.state.into(),
                    vault: vault_ref(&vault.vault, vault.role),
                    legacy_key: vault.legacy_key,
                })
                .collect(),
            successors: view
                .successors
                .into_iter()
                .map(|successor| SuccessorView {
                    vault: successor.vault.into(),
                    pairing: successor.pairing.into(),
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultSlot {
    pub chain_id: u64,
    pub safe: String,
    pub delay: String,
    /// False for a pad: its answers are dropped once they arrive.
    pub real: bool,
}

/// Every read of one chain's slot cycle, the same size whatever the book holds.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SlotPlan {
    pub slots: Vec<VaultSlot>,
    /// One address per guarded slot, whose balance is read in the same batch.
    pub reserves: Vec<String>,
}

/// The raw answers to `book_delay_nonce_reads`, in the same order.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DelayReads {
    pub tx_nonce: Vec<u8>,
    pub queue_nonce: Vec<u8>,
}

/// A guardian key this wallet could hold, with the address it derives to.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GuardianCandidate {
    pub key: GuardianKey,
    pub address: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RecoveredVault {
    pub role: VaultRole,
    /// The wallet account that owns it, for an owned vault.
    pub account: u32,
    pub config: VaultConfig,
    /// Unix seconds.
    pub found_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Recovered {
    pub book: Vec<u8>,
    /// The vault is guarded with wallet account 0, which must now be reserved for guarding.
    pub reserve_account_zero: bool,
    /// False when the user did not vouch for the other key and nothing was pinned.
    pub pinned: bool,
}

/// A release request that passed every check, bound to the pairing and vault it came
/// through. Only `pair_verify_release_request` makes one, and only `pair_release_reply` takes
/// it, so an answer can never go to an owner other than the one that asked.
#[derive(Debug, uniffi::Object)]
pub struct ReleaseTicket {
    inner: core::ReleaseTicket,
}

#[uniffi::export]
impl ReleaseTicket {
    pub fn vault(&self) -> VaultKey {
        self.inner.vault().into()
    }

    /// Unix seconds.
    pub fn expires_at(&self) -> u64 {
        self.inner.expires_at()
    }
}

impl ReleaseTicket {
    pub(crate) fn new(inner: core::ReleaseTicket) -> Arc<Self> {
        Arc::new(Self { inner })
    }

    pub(crate) const fn inner(&self) -> &core::ReleaseTicket {
        &self.inner
    }
}

fn address_of(text: &str) -> Result<Address, BookError> {
    parse_address(text).map_err(|_| BookError::Malformed)
}

fn pairing_id(bytes: &[u8]) -> Result<core::PairingId, BookError> {
    bytes
        .try_into()
        .map(core::PairingId)
        .map_err(|_| BookError::Malformed)
}

/// The pin in `vault`, which must name the role this transition is for.
fn pin_of(vault: &VaultRef, role: VaultRole) -> Result<core::VaultPin, BookError> {
    if vault.role != role {
        return Err(BookError::Mismatch);
    }
    vigil_core::policy::VaultRef::try_from(vault)
        .map(core::VaultPin::from)
        .map_err(|_| BookError::Malformed)
}

fn snapshot(reads: VaultSnapshot) -> vigil_core::vault::VaultSnapshot {
    vigil_core::vault::VaultSnapshot {
        results: reads.results,
    }
}

fn amount(text: &str) -> Result<U256, BookError> {
    parse_amount(text).map_err(|_| BookError::Malformed)
}

fn vault_ref(pin: &core::VaultPin, role: core::VaultRole) -> VaultRef {
    VaultRef {
        role: role.into(),
        chain_id: pin.chain_id,
        safe: pin.safe.to_string(),
        delay: pin.delay.to_string(),
        canceller: pin.canceller.to_string(),
        guardian: pin.guardian.to_string(),
        owner: pin.owner.to_string(),
    }
}

pub(crate) fn decode(book: &[u8]) -> Result<PairingBook, BookError> {
    PairingBook::decode(book).map_err(Into::into)
}

/// Decodes `book`, applies `change` and encodes the result.
fn transition(
    book: &[u8],
    change: impl FnOnce(&PairingBook) -> Result<PairingBook, BookError>,
) -> Result<Vec<u8>, BookError> {
    change(&decode(book)?).map(|next| next.encode())
}

/// The book of a persona that has never paired.
#[uniffi::export]
pub fn book_empty() -> Vec<u8> {
    PairingBook::empty().encode()
}

#[uniffi::export]
pub fn book_view(book: Vec<u8>) -> Result<BookView, BookError> {
    guarded(|| Ok(decode(&book)?.view().into()))
}

/// The book an install that stored the old single pairing record starts from. `accounts` are
/// this persona's wallet addresses by index, to place vaults whose pairing is gone. Anything
/// that does not convert exactly is `Unreadable`, never an empty book.
#[uniffi::export]
pub fn book_from_record_json(json: Vec<u8>, accounts: Vec<String>) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        let accounts = accounts
            .iter()
            .map(|text| address_of(text))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(PairingBook::from_record_json(&json, &accounts)?.encode())
    })
}

/// The record the exchange exports check frames against, for one pairing of the book.
#[uniffi::export]
pub fn book_record(book: Vec<u8>, pairing: Vec<u8>) -> Result<PairedRecord, BookError> {
    guarded(|| {
        decode(&book)?
            .pairing(&pairing_id(&pairing)?)
            .map(|pairing| pairing.record().into())
            .ok_or(BookError::NotPaired)
    })
}

#[uniffi::export]
pub fn book_slot_plan(book: Vec<u8>, chain_id: u64) -> Result<SlotPlan, BookError> {
    guarded(|| {
        let plan = decode(&book)?.slot_plan(chain_id);
        Ok(SlotPlan {
            slots: plan
                .slots
                .into_iter()
                .map(|slot| VaultSlot {
                    chain_id: slot.chain_id,
                    safe: slot.safe.to_string(),
                    delay: slot.delay.to_string(),
                    real: slot.real,
                })
                .collect(),
            reserves: plan.reserves.iter().map(ToString::to_string).collect(),
        })
    })
}

#[uniffi::export]
pub fn book_paired(
    book: Vec<u8>,
    record: PairedRecord,
    key: PairKey,
) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        transition(&book, |book| {
            let record = core::PairedRecord::try_from(record).map_err(|_| BookError::Malformed)?;
            Ok(book.paired(record, key.try_into()?)?)
        })
    })
}

#[uniffi::export]
pub fn book_planned(book: Vec<u8>, pairing: Vec<u8>, salt: Vec<u8>) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        transition(&book, |book| {
            let salt = B256::try_from(salt.as_slice()).map_err(|_| BookError::Malformed)?;
            Ok(book.planned(&pairing_id(&pairing)?, salt)?)
        })
    })
}

#[uniffi::export]
pub fn book_provisional(
    book: Vec<u8>,
    pairing: Vec<u8>,
    pin: VaultRef,
) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        transition(&book, |book| {
            let id = pairing_id(&pairing)?;
            // A pairing the book does not hold is refused by the core itself.
            let role = book.pairing(&id).map_or(pin.role, |held| held.role.into());
            Ok(book.provisional(&id, pin_of(&pin, role)?)?)
        })
    })
}

#[uniffi::export]
pub fn book_verified(
    book: Vec<u8>,
    vault: VaultKey,
    reads: VaultSnapshot,
) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        transition(&book, |book| {
            Ok(book.verified((&vault).try_into()?, &snapshot(reads))?)
        })
    })
}

/// Owner: the replacement pin and the pairing with the new guardian, for Safe step
/// `safe_nonce` (decimal).
#[uniffi::export]
pub fn book_staged(
    book: Vec<u8>,
    vault: VaultKey,
    replacement: VaultRef,
    successor: PairedRecord,
    safe_nonce: String,
) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        transition(&book, |book| {
            let successor =
                core::PairedRecord::try_from(successor).map_err(|_| BookError::Malformed)?;
            Ok(book.staged(
                (&vault).try_into()?,
                pin_of(&replacement, VaultRole::Owner)?,
                successor,
                amount(&safe_nonce)?,
            )?)
        })
    })
}

/// Guardian: the replacement this phone co-signs for Safe step `safe_nonce` (decimal).
#[uniffi::export]
pub fn book_handing_over(
    book: Vec<u8>,
    vault: VaultKey,
    replacement: VaultRef,
    safe_nonce: String,
) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        transition(&book, |book| {
            Ok(book.handing_over(
                (&vault).try_into()?,
                pin_of(&replacement, VaultRole::Guardian)?,
                amount(&safe_nonce)?,
            )?)
        })
    })
}

#[uniffi::export]
pub fn book_cosigned(book: Vec<u8>, vault: VaultKey) -> Result<Vec<u8>, BookError> {
    guarded(|| transition(&book, |book| Ok(book.cosigned((&vault).try_into()?)?)))
}

#[uniffi::export]
pub fn book_replaced(
    book: Vec<u8>,
    vault: VaultKey,
    reads: VaultSnapshot,
) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        transition(&book, |book| {
            Ok(book.replaced((&vault).try_into()?, &snapshot(reads))?)
        })
    })
}

#[uniffi::export]
pub fn book_joined(
    book: Vec<u8>,
    pairing: Vec<u8>,
    moved: Frame,
    reads: VaultSnapshot,
) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        transition(&book, |book| {
            let moved = core::Frame::try_from(&moved).map_err(|_| BookError::Malformed)?;
            Ok(book.joined(&pairing_id(&pairing)?, &moved, &snapshot(reads))?)
        })
    })
}

#[uniffi::export]
impl Session {
    /// A vault pinned from a plan. `NoMatchingKey` for a guardian pairing whose key this
    /// session no longer derives; `Internal` while locked.
    pub fn book_provisional(
        &self,
        book: Vec<u8>,
        pairing: Vec<u8>,
        pin: VaultRef,
    ) -> Result<Vec<u8>, BookError> {
        guarded(|| {
            transition(&book, |book| {
                let id = pairing_id(&pairing)?;
                // A pairing the book does not hold is refused by the core itself.
                let role = book.pairing(&id).map_or(pin.role, |held| held.role.into());
                let pin = pin_of(&pin, role)?;
                self.with_open(BookError::Internal, BookError::Internal, |session| {
                    Ok(session.book_provisional(book, &id, pin)?)
                })
            })
        })
    }

    /// Guardian: a vault handed over after the owner replaced the old guardian with this one.
    /// Errors as [`Self::book_provisional`].
    pub fn book_joined(
        &self,
        book: Vec<u8>,
        pairing: Vec<u8>,
        moved: Frame,
        reads: VaultSnapshot,
    ) -> Result<Vec<u8>, BookError> {
        guarded(|| {
            transition(&book, |book| {
                let moved = core::Frame::try_from(&moved).map_err(|_| BookError::Malformed)?;
                let id = pairing_id(&pairing)?;
                let reads = snapshot(reads);
                self.with_open(BookError::Internal, BookError::Internal, |session| {
                    Ok(session.book_joined(book, &id, &moved, &reads)?)
                })
            })
        })
    }

    /// A vault found again from the seed alone. `candidates` are every guardian key this
    /// persona could hold; `vouched` is the user's own answer for a vault no pairing vouches
    /// for. An owned vault is pinned only when its account derives the vault's owner, else
    /// `Mismatch`. `Internal` while locked.
    pub fn recover_vault(
        &self,
        book: Vec<u8>,
        candidates: Vec<GuardianCandidate>,
        vault: RecoveredVault,
        reads: VaultSnapshot,
        vouched: bool,
    ) -> Result<Recovered, BookError> {
        guarded(|| {
            let (candidates, vault) = recovered_inputs(&candidates, &vault)?;
            let book = decode(&book)?;
            let reads = snapshot(reads);
            let found = self.with_open(BookError::Internal, BookError::Internal, |session| {
                Ok(session.recovered(&book, &candidates, &vault, &reads, vouched)?)
            })?;
            Ok(recovered(&found))
        })
    }
}

type Candidates = Vec<(vigil_core::pairing::GuardianKey, Address)>;

fn recovered_inputs(
    candidates: &[GuardianCandidate],
    vault: &RecoveredVault,
) -> Result<(Candidates, core::RecoveredVault), BookError> {
    let candidates = candidates
        .iter()
        .map(|candidate| Ok((candidate.key.into(), address_of(&candidate.address)?)))
        .collect::<Result<Vec<_>, BookError>>()?;
    let vault = core::RecoveredVault {
        role: vault.role.into(),
        account: vault.account,
        config: vault.config.parse().map_err(|_| BookError::Malformed)?,
        found_at: vault.found_at,
    };
    Ok((candidates, vault))
}

fn recovered(found: &core::Recovered) -> Recovered {
    Recovered {
        book: found.book.encode(),
        reserve_account_zero: found.reserve_account_zero,
        pinned: found.pinned,
    }
}

#[uniffi::export]
pub fn book_forget(book: Vec<u8>, vault: VaultKey) -> Result<Vec<u8>, BookError> {
    guarded(|| transition(&book, |book| Ok(book.forget((&vault).try_into()?)?)))
}

/// Drops every pairing step that has not reached a vault yet.
#[uniffi::export]
pub fn book_abandon(book: Vec<u8>) -> Result<Vec<u8>, BookError> {
    guarded(|| transition(&book, |book| Ok(book.abandon())))
}

/// Guardian: what this phone calls the owner of `pairing`.
#[uniffi::export]
pub fn book_renamed(book: Vec<u8>, pairing: Vec<u8>, name: String) -> Result<Vec<u8>, BookError> {
    guarded(|| {
        transition(&book, |book| {
            Ok(book.renamed(&pairing_id(&pairing)?, &name)?)
        })
    })
}

/// The two Delay reads a guardian's cancel is built from, for a vault this persona guards.
#[uniffi::export]
pub fn book_delay_nonce_reads(book: Vec<u8>, vault: VaultKey) -> Result<Vec<ChainCall>, BookError> {
    guarded(|| {
        Ok(decode(&book)?
            .delay_nonce_reads((&vault).try_into()?)?
            .into_iter()
            .map(Into::into)
            .collect())
    })
}

/// A book that cannot be read guards nothing, so a request against it is not available.
pub(crate) fn guarding_book(book: &[u8]) -> Result<PairingBook, PairError> {
    PairingBook::decode(book).map_err(|_| PairError::NotAvailable)
}
