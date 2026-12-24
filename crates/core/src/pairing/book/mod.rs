//! The pairing book of one persona: who it is paired with, in which role, and which vaults it
//! recognises for each pairing.
//!
//! A persona owns vaults guarded by other people and guards vaults of others at the same time.
//! Every vault pin belongs to one pairing, and the book holds the rules that keep a key from
//! signing for the wrong vault:
//!
//! - A `(chain, Safe)` is in at most one active pin across the whole book, so no second pairing
//!   can rebind a vault and no vault is both owned and guarded.
//! - There is at most one active pairing per role and peer, and a pairing that holds a checked
//!   vault is replaced only through the guardian replacement flow.
//! - A persona owns at most [`MAX_OWNED_VAULTS`] and guards at most [`MAX_GUARDED_VAULTS`].
//!   Pins kept after a replacement or a forget are inactive: they count for neither and the
//!   newest [`MAX_INACTIVE_PINS`] of them are kept.
//!
//! Every transition is a pure function that returns a new book or an error and leaves the old
//! one unchanged. Native code stores the bytes and is their only writer.

mod codec;
mod record;
mod release;

use alloy_primitives::{Address, B256, U256, keccak256};

use super::{
    Frame, PairParams, PairRole, PairedRecord, label_is_plain, owner_name_is_plain, verify_move,
};
use crate::policy::VaultRef;
pub use crate::policy::VaultRole;
use crate::vault::{
    ChainCall, DELAY_EXPIRATION_SECS, VaultConfig, VaultParams, VaultSnapshot,
    pad_guardian_addresses, pad_vaults, vault_plan, vault_verify,
};

pub use crate::vault::{MAX_GUARDED_VAULTS, MAX_OWNED_VAULTS, VAULT_SLOTS};
pub use release::ReleaseTicket;

/// Inactive pins kept after a replacement or a forget. A guardian can still return its gas
/// reserve from the key of one of these.
pub const MAX_INACTIVE_PINS: usize = 8;
pub const BOOK_VERSION: u8 = 1;
/// Guardian replacements kept for one Safe step of one vault: the latest and the ones before it.
/// Any of them can be what the chain ends up showing, because each carries its own canceller and
/// signatures for an earlier one stay valid until the step is used.
pub const MAX_ATTEMPTS: usize = 8;
/// Guardian keys a persona derives, one per guardian pairing.
pub const GUARDIAN_KEYS: u8 = 64;
/// Wallet accounts `0..OWNER_ACCOUNTS` can own a vault: the ones the wallet list can hold,
/// so a seed recovery finds every owner again.
pub const OWNER_ACCOUNTS: u32 = 64;

const RESTORED_DOMAIN: &[u8] = b"vigil-restored-pairing-v1";
/// A restored pairing never exchanged keys, so it holds this key that matches no signature.
pub(crate) const RESTORED_PUBKEY: [u8; 33] = {
    let mut key = [0u8; 33];
    key[0] = 2;
    key
};

/// A pairing's identity: the transcript both phones hashed, or for a pairing restored from
/// words, a hash of the two addresses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct PairingId(pub [u8; 32]);

/// Which guardian key a guardian pairing signs with. `Legacy` is wallet account 0 of an
/// install that paired as a guardian before guardian keys existed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GuardianKey {
    Legacy,
    Tree { index: u8 },
}

/// The key a pairing uses on this phone: a wallet account for an owner, a guardian key for a
/// guardian, with the address it was derived to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PairKey {
    Account { index: u32 },
    Guardian { key: GuardianKey, address: Address },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PinState {
    /// Pinned from a plan; the vault has not been checked on the chain yet.
    Provisional,
    Checked,
    /// No longer this pairing's vault. `successor` is the guardian that took over, or the zero
    /// address when the user forgot the vault.
    Inactive {
        successor: Address,
    },
}

impl PinState {
    const fn is_active(self) -> bool {
        matches!(self, Self::Provisional | Self::Checked)
    }
}

impl VaultRole {
    const fn from_pair_role(role: PairRole) -> Self {
        match role {
            PairRole::Main => Self::Owner,
            PairRole::Guardian => Self::Guardian,
        }
    }

    const fn pair_role(self) -> PairRole {
        match self {
            Self::Owner => PairRole::Main,
            Self::Guardian => PairRole::Guardian,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultKey {
    pub chain_id: u64,
    pub safe: Address,
}

/// The addresses a pin holds for one vault. The role comes from the pairing that holds it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultPin {
    pub chain_id: u64,
    pub safe: Address,
    pub delay: Address,
    pub canceller: Address,
    pub guardian: Address,
    pub owner: Address,
}

impl VaultPin {
    /// The pin as the signing policy takes it, for the role this persona holds.
    #[must_use]
    pub const fn with_role(self, role: VaultRole) -> VaultRef {
        VaultRef {
            role,
            chain_id: self.chain_id,
            safe: self.safe,
            delay: self.delay,
            canceller: self.canceller,
            guardian: self.guardian,
            owner: self.owner,
        }
    }
}

impl From<VaultRef> for VaultPin {
    fn from(vault: VaultRef) -> Self {
        Self {
            chain_id: vault.chain_id,
            safe: vault.safe,
            delay: vault.delay,
            canceller: vault.canceller,
            guardian: vault.guardian,
            owner: vault.owner,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum BookError {
    #[error("the pairing book cannot be read")]
    Unreadable,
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
}

/// One pairing as the book shows it. Public data only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BookPairing {
    pub id: PairingId,
    pub role: VaultRole,
    pub key: PairKey,
    pub own: Address,
    pub peer: Address,
    /// [`RESTORED_PUBKEY`] for a pairing restored from words.
    pub peer_pubkey: [u8; 33],
    pub peer_label: String,
    /// What the owner asked to be called. Untrusted text; a guardian may rename it locally.
    pub owner_name: String,
    pub params: PairParams,
    pub created_at: u64,
    /// Restored from words: no key was exchanged, so anything that needs the other phone's
    /// signature stays closed until the two phones pair again.
    pub restored: bool,
}

impl BookPairing {
    /// The record the exchange functions check frames against.
    #[must_use]
    pub fn record(&self) -> PairedRecord {
        PairedRecord {
            role: self.role.pair_role(),
            own: self.own,
            peer: self.peer,
            peer_pubkey: self.peer_pubkey,
            peer_label: self.peer_label.clone(),
            owner_name: self.owner_name.clone(),
            params: self.params,
            created_at: self.created_at,
            transcript: self.id.0,
        }
    }

    fn from_record(record: &PairedRecord, key: PairKey) -> Self {
        Self {
            id: PairingId(record.transcript),
            role: VaultRole::from_pair_role(record.role),
            key,
            own: record.own,
            peer: record.peer,
            peer_pubkey: record.peer_pubkey,
            peer_label: record.peer_label.clone(),
            owner_name: record.owner_name.clone(),
            params: record.params,
            created_at: record.created_at,
            restored: false,
        }
    }

    fn config(&self, pin: &VaultPin) -> VaultConfig {
        VaultConfig {
            chain_id: pin.chain_id,
            safe: pin.safe,
            delay: pin.delay,
            canceller: pin.canceller,
            owner: pin.owner,
            guardian: pin.guardian,
            cooldown_secs: self.params.cooldown_secs,
            expiration_secs: self.params.expiration_secs,
        }
    }

    /// Whether `pin` is a vault between the two ends of this pairing, on its network.
    fn fits(&self, pin: &VaultPin) -> bool {
        let (owner, guardian) = match self.role {
            VaultRole::Owner => (self.own, self.peer),
            VaultRole::Guardian => (self.peer, self.own),
        };
        pin.owner == owner && pin.guardian == guardian && pin.chain_id == self.params.chain_id
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultView {
    pub pairing: PairingId,
    pub role: VaultRole,
    pub state: PinState,
    pub vault: VaultPin,
    /// Guarded with the wallet's account 0, from before guardian keys existed.
    pub legacy_key: bool,
}

/// The pairing a staged guardian replacement hands an owned vault to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SuccessorView {
    pub vault: VaultKey,
    pub pairing: BookPairing,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BookView {
    pub pairings: Vec<BookPairing>,
    pub vaults: Vec<VaultView>,
    pub successors: Vec<SuccessorView>,
}

/// One of the vault slots a persona reads on every path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultSlot {
    pub chain_id: u64,
    pub safe: Address,
    pub delay: Address,
    /// False for a pad: its answers are dropped once they arrive.
    pub real: bool,
}

/// Every read of one chain's slot cycle: the vault slots, owned first, then the guarded slots'
/// gas reserves. Its size depends only on whether the chain has pads, never on the book.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SlotPlan {
    pub slots: Vec<VaultSlot>,
    /// One address per guarded slot, whose balance is read in the same batch.
    pub reserves: Vec<Address>,
}

/// A vault found again from the seed alone, with what the user or the chain says about it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecoveredVault {
    pub role: VaultRole,
    /// The wallet account that owns it, for an owned vault.
    pub account: u32,
    pub config: VaultConfig,
    /// Unix seconds, kept as the restored pairing's creation time.
    pub found_at: u64,
}

/// The outcome of [`PairingBook::recovered`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recovered {
    pub book: PairingBook,
    /// The vault is guarded with wallet account 0, which must now be reserved for guarding.
    pub reserve_account_zero: bool,
    /// False when the user did not vouch for the other key and nothing was pinned.
    pub pinned: bool,
}

/// The raw answers to [`PairingBook::delay_nonce_reads`], in the same order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DelayReads {
    pub tx_nonce: Vec<u8>,
    pub queue_nonce: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Entry {
    pairing: BookPairing,
    /// Owner only: the salt of the plan shown to the guardian and not yet spent.
    plan_salt: Option<B256>,
    /// Every pin it held went inactive; it is kept only for those pins.
    retired: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Pin {
    pairing: PairingId,
    vault: VaultPin,
    state: PinState,
}

impl Pin {
    fn key(&self) -> VaultKey {
        VaultKey {
            chain_id: self.vault.chain_id,
            safe: self.vault.safe,
        }
    }

    fn is_active_for(&self, vault: VaultKey) -> bool {
        self.state.is_active() && self.key() == vault
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Attempt {
    pin: VaultPin,
    /// Owner only: the pairing with the new guardian. `None` on a guardian and for an attempt
    /// whose new guardian this phone holds no pairing with, which can then never be applied.
    successor: Option<BookPairing>,
    cosigned: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Staged {
    vault: VaultKey,
    /// The Safe step the attempts were signed for, when known.
    safe_nonce: Option<U256>,
    /// Oldest first.
    attempts: Vec<Attempt>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PairingBook {
    pairings: Vec<Entry>,
    pins: Vec<Pin>,
    staged: Vec<Staged>,
}

fn restored_id(role: VaultRole, own: Address, peer: Address) -> PairingId {
    let mut data = RESTORED_DOMAIN.to_vec();
    data.push(role.pair_role().code());
    data.extend_from_slice(own.as_slice());
    data.extend_from_slice(peer.as_slice());
    PairingId(keccak256(data).0)
}

/// Whether `peer` is one of `own`, checked against every entry without stopping early, so the
/// time it takes does not say which set or how far in.
#[must_use]
pub fn holds_own_key(own: &[Address], peer: Address) -> bool {
    own.iter().fold(false, |found, key| found | (*key == peer))
}

/// Refuses a pairing whose other end is a key of this persona or of its seed's decoy: both
/// signatures of a vault would then sit under one secret.
///
/// # Errors
///
/// `SelfGuarding` when `peer` is in `own`.
pub fn check_not_self(own: &[Address], peer: Address) -> Result<(), BookError> {
    if holds_own_key(own, peer) {
        Err(BookError::SelfGuarding)
    } else {
        Ok(())
    }
}

impl PairingBook {
    #[must_use]
    pub fn empty() -> Self {
        Self::default()
    }

    /// # Errors
    ///
    /// `Unreadable` for bytes this code did not write: another version, a field of the wrong
    /// shape, a broken rule, or any encoding other than the one [`Self::encode`] produces.
    pub fn decode(bytes: &[u8]) -> Result<Self, BookError> {
        codec::decode(bytes)
    }

    #[must_use]
    pub fn encode(&self) -> Vec<u8> {
        codec::encode(self)
    }

    /// The book that replaces the pairing record native code kept before the book existed,
    /// from that record's JSON section. `accounts` are this persona's wallet account addresses
    /// in index order, which name the account of a pin the record kept without a pairing.
    ///
    /// A book is returned only after it decoded from its own bytes to itself and signs for
    /// exactly the vaults the record signed for. The caller still keeps the record until both
    /// are written in one sealed write.
    ///
    /// # Errors
    ///
    /// `Unreadable` for a record the native code would not have read either, or one that does
    /// not fit the book's rules. The record then stays in force.
    pub fn from_record_json(json: &[u8], accounts: &[Address]) -> Result<Self, BookError> {
        record::convert(json, accounts)
    }

    #[must_use]
    pub fn view(&self) -> BookView {
        BookView {
            pairings: self.pairings.iter().map(|e| e.pairing.clone()).collect(),
            vaults: self
                .pins
                .iter()
                .filter_map(|pin| {
                    let entry = self.entry(&pin.pairing)?;
                    Some(VaultView {
                        pairing: pin.pairing,
                        role: entry.pairing.role,
                        state: pin.state,
                        vault: pin.vault,
                        legacy_key: matches!(
                            entry.pairing.key,
                            PairKey::Guardian {
                                key: GuardianKey::Legacy,
                                ..
                            }
                        ),
                    })
                })
                .collect(),
            successors: self
                .staged
                .iter()
                .filter_map(|staged| {
                    let pairing = staged.attempts.last()?.successor.clone()?;
                    Some(SuccessorView {
                        vault: staged.vault,
                        pairing,
                    })
                })
                .collect(),
        }
    }

    /// The active pins, owned and guarded, for the signing context.
    #[must_use]
    pub fn vault_refs(&self) -> Vec<VaultRef> {
        self.pins
            .iter()
            .filter(|pin| pin.state.is_active())
            .filter_map(|pin| Some(pin.vault.with_role(self.role_of_pin(pin)?)))
            .collect()
    }

    /// The role this persona holds for `vault`, if it has an active pin for it.
    #[must_use]
    pub fn role_of(&self, vault: VaultKey) -> Option<VaultRole> {
        let pin = self.active_pin(vault)?;
        Some(self.entry(&pin.pairing)?.pairing.role)
    }

    /// Whether any pairing signs with a key from the guardian words, so they cannot be
    /// replaced. That covers one still waiting for its plan, whose owner already holds the
    /// key's address, and a retired one kept for its pins, whose key may still hold a gas
    /// reserve. A legacy guardian key comes from the wallet phrase and does not count.
    #[must_use]
    pub fn uses_guardian_words(&self) -> bool {
        self.pairings.iter().any(|e| {
            matches!(
                e.pairing.key,
                PairKey::Guardian {
                    key: GuardianKey::Tree { .. },
                    ..
                }
            )
        })
    }

    /// Wallet account indices that key an owner pairing still in force, whether or not its
    /// vault is set up yet: the account must stay, because the vault names its address.
    #[must_use]
    pub fn owner_indices(&self) -> Vec<u32> {
        let mut indices: Vec<u32> = self
            .pairings
            .iter()
            .filter(|e| !e.retired && e.pairing.role == VaultRole::Owner)
            .filter_map(|e| match e.pairing.key {
                PairKey::Account { index } => Some(index),
                PairKey::Guardian { .. } => None,
            })
            .collect();
        indices.sort_unstable();
        indices.dedup();
        indices
    }

    /// The pairing `id`, active or retired.
    #[must_use]
    pub fn pairing(&self, id: &PairingId) -> Option<BookPairing> {
        self.entry(id).map(|e| e.pairing.clone())
    }

    /// The active pin for `vault` and its pairing, if this persona guards it.
    ///
    /// # Errors
    ///
    /// `NotPaired` for a vault this persona owns, does not know, or no longer guards.
    pub fn guarded(&self, vault: VaultKey) -> Result<(VaultPin, BookPairing), BookError> {
        let pin = self.active_pin(vault).ok_or(BookError::NotPaired)?;
        let entry = self.entry(&pin.pairing).ok_or(BookError::NotPaired)?;
        if entry.pairing.role != VaultRole::Guardian {
            return Err(BookError::NotPaired);
        }
        Ok((pin.vault, entry.pairing.clone()))
    }

    /// The newest guardian pin for `vault`, active or inactive, so a guardian can return the
    /// gas reserve of a vault it stopped guarding.
    ///
    /// # Errors
    ///
    /// `NotPaired` when this persona never guarded `vault`.
    pub fn guardian_key_for(&self, vault: VaultKey) -> Result<PairKey, BookError> {
        self.pins
            .iter()
            .rev()
            .filter(|pin| pin.key() == vault)
            .find_map(|pin| {
                let entry = self.entry(&pin.pairing)?;
                (entry.pairing.role == VaultRole::Guardian).then_some(entry.pairing.key)
            })
            .ok_or(BookError::NotPaired)
    }

    /// The address read for each guarded slot's gas reserve: the guardian address of each
    /// active guarded pin in book order, and a pad guardian address for each empty slot.
    #[must_use]
    pub fn guardian_addresses(&self) -> [Address; MAX_GUARDED_VAULTS] {
        let mut out = [Address::ZERO; MAX_GUARDED_VAULTS];
        let mut guarded = self
            .active_with_role(VaultRole::Guardian)
            .map(|pin| pin.guardian);
        let pads = crate::vault::pad_guardian_address_list();
        debug_assert_eq!(pads.len(), MAX_GUARDED_VAULTS);
        for (slot, pad) in out.iter_mut().zip(pads) {
            *slot = guarded.next().unwrap_or(pad);
        }
        out
    }

    /// The reads of one slot cycle on `chain_id`: [`VAULT_SLOTS`] vault slots and
    /// [`MAX_GUARDED_VAULTS`] reserves on a chain with pads, the same for every book. On a chain
    /// without pads only the real vaults are listed, so none goes unwatched.
    #[must_use]
    pub fn slot_plan(&self, chain_id: u64) -> SlotPlan {
        let pads = pad_vaults(chain_id);
        let pad_reserves = pad_guardian_addresses(chain_id);
        let on_chain = |role| {
            self.active_with_role(role)
                .filter(move |pin| pin.chain_id == chain_id)
                .collect::<Vec<_>>()
        };
        let (owned, guarded) = (on_chain(VaultRole::Owner), on_chain(VaultRole::Guardian));
        let real = |pin: &VaultPin| VaultSlot {
            chain_id,
            safe: pin.safe,
            delay: pin.delay,
            real: true,
        };
        let pad_slot = |index: usize| {
            pads.get(index).map(|pad| VaultSlot {
                chain_id,
                safe: pad.safe,
                delay: pad.delay,
                real: false,
            })
        };
        let mut slots: Vec<VaultSlot> = owned.iter().map(real).collect();
        slots.extend((owned.len()..MAX_OWNED_VAULTS).filter_map(pad_slot));
        slots.extend(guarded.iter().map(real));
        slots.extend((MAX_OWNED_VAULTS + guarded.len()..VAULT_SLOTS).filter_map(pad_slot));
        let mut reserves: Vec<Address> = guarded.iter().map(|pin| pin.guardian).collect();
        reserves.extend(pad_reserves.iter().skip(guarded.len()).copied());
        SlotPlan { slots, reserves }
    }

    /// The lowest guardian key index no pairing of this book uses and the chain shows unused.
    /// `used_on_chain` holds, per index, whether that key has a nonce or balance on the chain,
    /// which after a restore is the only trace of a vault not found again yet.
    ///
    /// # Errors
    ///
    /// `KeysExhausted` when every index is taken.
    pub fn next_guardian_index(
        &self,
        used_on_chain: &[bool; GUARDIAN_KEYS as usize],
    ) -> Result<u8, BookError> {
        (0..GUARDIAN_KEYS)
            .zip(used_on_chain)
            .find(|(index, used)| !**used && !self.uses_tree_index(*index))
            .map(|(index, _)| index)
            .ok_or(BookError::KeysExhausted)
    }

    /// The two Delay reads a guardian's cancel of `vault` is checked against, from the pin.
    ///
    /// # Errors
    ///
    /// `NotPaired` unless this persona guards `vault`.
    pub fn delay_nonce_reads(&self, vault: VaultKey) -> Result<[ChainCall; 2], BookError> {
        let (pin, _) = self.guarded(vault)?;
        let read = |signature: &str| ChainCall {
            to: pin.delay,
            data: keccak256(signature)
                .get(..4)
                .map(<[u8]>::to_vec)
                .unwrap_or_default(),
            value: U256::ZERO,
        };
        Ok([read("txNonce()"), read("queueNonce()")])
    }

    /// A confirmed pairing joins the book with the key it used.
    ///
    /// # Errors
    ///
    /// `WrongState` for a key that does not fit the role or a guardian index already used,
    /// `Mismatch` for a record with text the exchange would refuse or a key for another
    /// address, `AlreadyPaired` for the same pairing again or a second one with a peer whose
    /// pairing holds a checked vault, `OwnedFull` or `GuardingFull` when no vault could be
    /// added under it.
    pub fn paired(&self, record: PairedRecord, key: PairKey) -> Result<Self, BookError> {
        let role = VaultRole::from_pair_role(record.role);
        match (role, key) {
            (VaultRole::Owner, PairKey::Account { index }) if index < OWNER_ACCOUNTS => {}
            (VaultRole::Guardian, PairKey::Guardian { key, address }) => {
                if address != record.own {
                    return Err(BookError::Mismatch);
                }
                // One guardian key per pairing: a key shared by two owners would link them.
                let key_used = self
                    .pairings
                    .iter()
                    .any(|e| e.pairing.role == VaultRole::Guardian && e.pairing.own == address);
                // An index past the key range is refused by the book's rules below.
                match key {
                    GuardianKey::Tree { index } => {
                        if key_used || self.uses_tree_index(index) {
                            return Err(BookError::WrongState);
                        }
                    }
                    GuardianKey::Legacy => return Err(BookError::WrongState),
                }
            }
            _ => return Err(BookError::WrongState),
        }
        if !label_is_plain(&record.peer_label) || !owner_name_is_plain(&record.owner_name) {
            return Err(BookError::Mismatch);
        }
        let pairing = BookPairing::from_record(&record, key);
        if self.entry(&pairing.id).is_some() {
            return Err(BookError::AlreadyPaired);
        }
        let mut next = self.clone();
        // An earlier pairing with the same peer gives way to the new one while it has no
        // vault past the chain check. An owner's unchecked pin names the same two addresses
        // and moves along; a guardian's names the earlier guardian key, so a guardian pairing
        // with any pin stays and the new one is refused.
        if let Some(old) = next.active_entry_with(role, pairing.peer) {
            let old_id = old.pairing.id;
            let movable = role == VaultRole::Owner
                && old.pairing.own == pairing.own
                && !next
                    .pins
                    .iter()
                    .any(|pin| pin.pairing == old_id && pin.state == PinState::Checked);
            if !movable && next.has_pins(&old_id) {
                return Err(BookError::AlreadyPaired);
            }
            for pin in next.pins.iter_mut().filter(|pin| pin.pairing == old_id) {
                pin.pairing = pairing.id;
            }
            next.pairings.retain(|e| e.pairing.id != old_id);
        }
        match role {
            VaultRole::Owner => {
                // One pending owner pairing at a time, so abandoned ones cannot pile up.
                let pending: Vec<PairingId> = next
                    .pairings
                    .iter()
                    .filter(|e| {
                        e.pairing.role == VaultRole::Owner
                            && !e.retired
                            && !next.has_pins(&e.pairing.id)
                    })
                    .map(|e| e.pairing.id)
                    .collect();
                next.pairings.retain(|e| !pending.contains(&e.pairing.id));
                if next.active_count(VaultRole::Owner) >= MAX_OWNED_VAULTS {
                    return Err(BookError::OwnedFull);
                }
            }
            VaultRole::Guardian => {
                if next.guarded_in_use() >= MAX_GUARDED_VAULTS {
                    return Err(BookError::GuardingFull);
                }
            }
        }
        next.pairings.push(Entry {
            pairing,
            plan_salt: None,
            retired: false,
        });
        next.checked()
    }

    /// The owner showed its guardian a plan with `salt`. One setup runs at a time, so an
    /// earlier unspent plan is replaced.
    ///
    /// # Errors
    ///
    /// `NotPaired` for an unknown or retired pairing, `WrongState` on a guardian pairing,
    /// `OwnedFull` when this persona owns as many checked vaults as it can.
    pub fn planned(&self, pairing: &PairingId, salt: B256) -> Result<Self, BookError> {
        let entry = self.active_entry(pairing)?;
        if entry.pairing.role != VaultRole::Owner {
            return Err(BookError::WrongState);
        }
        if self.checked_count(VaultRole::Owner) >= MAX_OWNED_VAULTS {
            return Err(BookError::OwnedFull);
        }
        let mut next = self.clone();
        for e in &mut next.pairings {
            e.plan_salt = (e.pairing.id == *pairing).then_some(salt);
        }
        next.checked()
    }

    /// A vault pinned from a plan before the chain shows it. An owner keeps one: the vault of
    /// its outstanding plan, which must derive from that plan's salt. A guardian keeps every
    /// one it was given, because each came in a plan the owner signed and may be deployed
    /// already; only when it is full does the oldest unchecked pin of the same pairing make
    /// room, so a few abandoned setups cannot lock it out.
    ///
    /// # Errors
    ///
    /// `NotPaired`, `WrongState` for an owner without an outstanding plan, `Mismatch` for a
    /// pin that is not between this pairing's ends or does not derive from the plan,
    /// `AlreadyPaired` for a vault another active pin holds, `OwnedFull` or `GuardingFull`.
    pub fn provisional(&self, pairing: &PairingId, pin: VaultPin) -> Result<Self, BookError> {
        let entry = self.active_entry(pairing)?;
        if !entry.pairing.fits(&pin) {
            return Err(BookError::Mismatch);
        }
        let key = VaultKey {
            chain_id: pin.chain_id,
            safe: pin.safe,
        };
        if let Some(held) = self.active_pin(key) {
            return if held.pairing == *pairing && held.vault == pin {
                Ok(self.clone())
            } else {
                Err(BookError::AlreadyPaired)
            };
        }
        let mut next = self.clone();
        match entry.pairing.role {
            VaultRole::Owner => {
                let salt = entry.plan_salt.ok_or(BookError::WrongState)?;
                let planned = vault_plan(&VaultParams {
                    chain_id: entry.pairing.params.chain_id,
                    owner: entry.pairing.own,
                    guardian: entry.pairing.peer,
                    cooldown_secs: entry.pairing.params.cooldown_secs,
                    salt: salt.to_vec(),
                })
                .map_err(|_| BookError::Mismatch)?
                .config;
                if planned.safe != pin.safe
                    || planned.delay != pin.delay
                    || planned.canceller != pin.canceller
                {
                    return Err(BookError::Mismatch);
                }
                next.pins.retain(|p| {
                    !(p.state == PinState::Provisional
                        && self.role_of_pin(p) == Some(VaultRole::Owner))
                });
                if next.active_count(VaultRole::Owner) >= MAX_OWNED_VAULTS {
                    return Err(BookError::OwnedFull);
                }
            }
            VaultRole::Guardian => {
                // This pairing's own reservation, held while it had no pin, is what the new
                // pin takes, so it is not counted twice.
                let reserved = usize::from(!next.has_active_pins(pairing));
                if next.guarded_in_use() + 1 - reserved > MAX_GUARDED_VAULTS {
                    let oldest = next
                        .pins
                        .iter()
                        .position(|p| p.pairing == *pairing && p.state == PinState::Provisional)
                        .ok_or(BookError::GuardingFull)?;
                    next.pins.remove(oldest);
                }
            }
        }
        next.pins.push(Pin {
            pairing: *pairing,
            vault: pin,
            state: PinState::Provisional,
        });
        next.checked()
    }

    /// The chain shows the provisional vault exactly as pinned; the pin stays for good and an
    /// owner's plan salt is spent.
    ///
    /// # Errors
    ///
    /// `NotPaired` without an active pin for `vault`, `Mismatch` when the reads differ.
    pub fn verified(&self, vault: VaultKey, reads: &VaultSnapshot) -> Result<Self, BookError> {
        let pin = *self.active_pin(vault).ok_or(BookError::NotPaired)?;
        if pin.state == PinState::Checked {
            return Ok(self.clone());
        }
        let entry = self.entry(&pin.pairing).ok_or(BookError::NotPaired)?;
        vault_verify(&entry.pairing.config(&pin.vault), reads).map_err(|_| BookError::Mismatch)?;
        let mut next = self.clone();
        next.set_state(vault, PinState::Checked);
        if let Some(e) = next
            .pairings
            .iter_mut()
            .find(|e| e.pairing.id == pin.pairing)
        {
            e.plan_salt = None;
        }
        next.checked()
    }

    /// Owner: stages the pin an owned vault takes once the guardian replacement signed for
    /// Safe step `safe_nonce` runs, with the pairing of the new guardian. A later step starts
    /// afresh; another attempt for the same step is kept beside the earlier ones.
    ///
    /// # Errors
    ///
    /// `NotPaired` unless this persona owns `vault` and it passed the chain check, `Mismatch`
    /// for a pin that changes anything but guardian and canceller or a successor that is not a
    /// pairing of this owner with that guardian, `AttemptsExhausted` past [`MAX_ATTEMPTS`].
    pub fn staged(
        &self,
        vault: VaultKey,
        replacement: VaultPin,
        successor: PairedRecord,
        safe_nonce: U256,
    ) -> Result<Self, BookError> {
        let (current, entry) = self.checked_pin_with_role(vault, VaultRole::Owner)?;
        let mut successor = BookPairing::from_record(&successor, entry.pairing.key);
        if successor.role != VaultRole::Owner
            || successor.own != current.owner
            || successor.peer != replacement.guardian
            || successor.params.chain_id != vault.chain_id
        {
            return Err(BookError::Mismatch);
        }
        if let Some(existing) = self.entry(&successor.id) {
            if existing.retired || existing.pairing.peer != successor.peer {
                return Err(BookError::Mismatch);
            }
            successor = existing.pairing.clone();
        }
        self.stage(vault, current, replacement, Some(successor), safe_nonce)
    }

    /// Owner: what a guardian replacement of `vault` is built from, the vault as this book
    /// pins it and the guardian of `successor`, so the transaction the owner signs never takes
    /// a vault or a guardian from the caller. `successor` must pass the same checks
    /// [`Self::staged`] applies to it.
    ///
    /// # Errors
    ///
    /// `NotPaired` unless this persona owns `vault` and it passed the chain check, `Mismatch`
    /// for a successor that is not a pairing of this owner, on the vault's network, with a
    /// guardian other than the current one.
    pub fn replacement_target(
        &self,
        vault: VaultKey,
        successor: &PairedRecord,
    ) -> Result<(VaultConfig, Address), BookError> {
        let (current, entry) = self.checked_pin_with_role(vault, VaultRole::Owner)?;
        if VaultRole::from_pair_role(successor.role) != VaultRole::Owner
            || successor.own != current.owner
            || successor.peer == current.guardian
            || successor.params.chain_id != vault.chain_id
        {
            return Err(BookError::Mismatch);
        }
        Ok((entry.pairing.config(&current), successor.peer))
    }

    /// Guardian: stages the pin a guarded vault takes once the replacement it co-signed for
    /// Safe step `safe_nonce` runs, so that only that change, and no claim about it, ends this
    /// phone's guarding.
    ///
    /// # Errors
    ///
    /// As [`Self::staged`], for a vault this persona guards.
    pub fn handing_over(
        &self,
        vault: VaultKey,
        replacement: VaultPin,
        safe_nonce: U256,
    ) -> Result<Self, BookError> {
        let (current, _) = self.checked_pin_with_role(vault, VaultRole::Guardian)?;
        self.stage(vault, current, replacement, None, safe_nonce)
    }

    /// Owner: the old guardian's signature for the latest staged replacement of `vault` arrived.
    ///
    /// # Errors
    ///
    /// `NotPaired` when nothing is staged for `vault`.
    pub fn cosigned(&self, vault: VaultKey) -> Result<Self, BookError> {
        let mut next = self.clone();
        let attempt = next
            .staged
            .iter_mut()
            .find(|s| s.vault == vault)
            .and_then(|s| s.attempts.last_mut())
            .ok_or(BookError::NotPaired)?;
        attempt.cosigned = true;
        next.checked()
    }

    /// The chain shows one of the staged replacements of `vault`. On an owner, the pin moves to
    /// the pairing with the new guardian, which must hold that guardian's signature; the old
    /// pin stays inactive. On the guardian that was replaced, its pin goes inactive.
    ///
    /// # Errors
    ///
    /// `NotPaired` when nothing is staged, `Mismatch` when the reads show none of the attempts,
    /// `WrongState` for an owner's attempt without the old guardian's signature or a pairing
    /// with the new guardian.
    pub fn replaced(&self, vault: VaultKey, reads: &VaultSnapshot) -> Result<Self, BookError> {
        let staged = self
            .staged
            .iter()
            .find(|s| s.vault == vault)
            .ok_or(BookError::NotPaired)?;
        let current = *self.active_pin(vault).ok_or(BookError::NotPaired)?;
        let entry = self.entry(&current.pairing).ok_or(BookError::NotPaired)?;
        // Every attempt is checked, so the time taken does not say which one the chain shows.
        let shown = staged.attempts.iter().fold(None, |found, attempt| {
            let matches = vault_verify(&entry.pairing.config(&attempt.pin), reads).is_ok();
            if matches { Some(attempt) } else { found }
        });
        let attempt = shown.ok_or(BookError::Mismatch)?;
        let mut next = self.clone();
        next.staged.retain(|s| s.vault != vault);
        next.set_state(
            vault,
            PinState::Inactive {
                successor: attempt.pin.guardian,
            },
        );
        if entry.pairing.role == VaultRole::Owner {
            let successor = attempt.successor.as_ref().ok_or(BookError::WrongState)?;
            if !attempt.cosigned || successor.peer != attempt.pin.guardian {
                return Err(BookError::WrongState);
            }
            let holder = match next.active_entry_with(VaultRole::Owner, successor.peer) {
                Some(existing) => existing.pairing.id,
                None => {
                    next.pairings.push(Entry {
                        pairing: successor.clone(),
                        plan_salt: None,
                        retired: false,
                    });
                    successor.id
                }
            };
            next.pins.push(Pin {
                pairing: holder,
                vault: attempt.pin,
                state: PinState::Checked,
            });
        }
        next.retire_idle();
        next.prune_inactive();
        next.checked()
    }

    /// Guardian: a vault the owner handed over after replacing its old guardian with this
    /// one, from a move frame signed over `pairing`, once the chain shows it as moved.
    ///
    /// # Errors
    ///
    /// `NotPaired` or `WrongState` for a pairing that cannot take it, `Mismatch` for a frame
    /// that does not verify or reads that differ, `AlreadyPaired`, `GuardingFull`.
    pub fn joined(
        &self,
        pairing: &PairingId,
        moved: &Frame,
        reads: &VaultSnapshot,
    ) -> Result<Self, BookError> {
        let entry = self.active_entry(pairing)?;
        if entry.pairing.role != VaultRole::Guardian {
            return Err(BookError::WrongState);
        }
        let moved = verify_move(&entry.pairing.record(), moved).map_err(|_| BookError::Mismatch)?;
        let pin = VaultPin {
            chain_id: moved.chain_id,
            safe: moved.safe,
            delay: moved.delay,
            canceller: moved.canceller,
            guardian: moved.guardian,
            owner: moved.owner,
        };
        let key = VaultKey {
            chain_id: pin.chain_id,
            safe: pin.safe,
        };
        if self.active_pin(key).is_some() {
            return Err(BookError::AlreadyPaired);
        }
        let reserved = usize::from(!self.has_active_pins(pairing));
        if self.guarded_in_use() + 1 - reserved > MAX_GUARDED_VAULTS {
            return Err(BookError::GuardingFull);
        }
        vault_verify(&entry.pairing.config(&pin), reads).map_err(|_| BookError::Mismatch)?;
        let mut next = self.clone();
        next.pins.push(Pin {
            pairing: *pairing,
            vault: pin,
            state: PinState::Checked,
        });
        next.checked()
    }

    /// A vault found again from the seed alone. The reads must show exactly that vault. For a
    /// guarded vault every candidate guardian key is compared, all of them every time, and
    /// the one the vault names signs for it from then on. A vault whose other key no pairing
    /// of this book vouches for is pinned only when `vouched`, which is the user's own answer
    /// in a window the app cannot answer.
    ///
    /// # Errors
    ///
    /// `Mismatch` when the reads differ or a known pin disagrees, `NoMatchingKey` when no
    /// candidate is the vault's guardian, `AlreadyPaired` for a vault held in the other role,
    /// `OwnedFull` or `GuardingFull`.
    pub fn recovered(
        &self,
        candidates: &[(GuardianKey, Address)],
        vault: &RecoveredVault,
        reads: &VaultSnapshot,
        vouched: bool,
    ) -> Result<Recovered, BookError> {
        if vault.role == VaultRole::Owner && vault.account >= OWNER_ACCOUNTS {
            return Err(BookError::WrongState);
        }
        let config = &vault.config;
        let matched = candidates.iter().fold(None, |found, (key, address)| {
            if *address == config.guardian {
                Some(*key)
            } else {
                found
            }
        });
        let (own, peer, key) = match vault.role {
            VaultRole::Owner => (
                config.owner,
                config.guardian,
                PairKey::Account {
                    index: vault.account,
                },
            ),
            VaultRole::Guardian => (
                config.guardian,
                config.owner,
                PairKey::Guardian {
                    key: matched.ok_or(BookError::NoMatchingKey)?,
                    address: config.guardian,
                },
            ),
        };
        if config.expiration_secs != DELAY_EXPIRATION_SECS {
            return Err(BookError::Mismatch);
        }
        vault_verify(config, reads).map_err(|_| BookError::Mismatch)?;
        let pin = VaultPin {
            chain_id: config.chain_id,
            safe: config.safe,
            delay: config.delay,
            canceller: config.canceller,
            guardian: config.guardian,
            owner: config.owner,
        };
        let reserve_account_zero = matches!(
            key,
            PairKey::Guardian {
                key: GuardianKey::Legacy,
                ..
            }
        );
        let key_of = VaultKey {
            chain_id: pin.chain_id,
            safe: pin.safe,
        };
        if let Some(known) = self.active_pin(key_of) {
            let same_role = self.role_of_pin(known) == Some(vault.role);
            return if known.vault == pin && same_role {
                Ok(Recovered {
                    book: self.clone(),
                    reserve_account_zero,
                    pinned: true,
                })
            } else if same_role {
                Err(BookError::Mismatch)
            } else {
                Err(BookError::AlreadyPaired)
            };
        }
        let existing = self
            .active_entry_with(vault.role, peer)
            .filter(|e| e.pairing.own == own)
            .map(|e| e.pairing.id);
        if existing.is_none() && !vouched {
            return Ok(Recovered {
                book: self.clone(),
                reserve_account_zero: false,
                pinned: false,
            });
        }
        let mut next = self.clone();
        let holder = match existing {
            Some(id) => id,
            None => {
                let id = restored_id(vault.role, own, peer);
                if next.entry(&id).is_some() {
                    // A retired restored pairing for the same two keys takes the vault back.
                    if let Some(e) = next.pairings.iter_mut().find(|e| e.pairing.id == id) {
                        e.retired = false;
                    }
                } else {
                    next.pairings.push(Entry {
                        pairing: BookPairing {
                            id,
                            role: vault.role,
                            key,
                            own,
                            peer,
                            peer_pubkey: RESTORED_PUBKEY,
                            peer_label: String::new(),
                            owner_name: String::new(),
                            params: PairParams {
                                chain_id: config.chain_id,
                                cooldown_secs: config.cooldown_secs,
                                expiration_secs: config.expiration_secs,
                            },
                            created_at: vault.found_at,
                            restored: true,
                        },
                        plan_salt: None,
                        retired: false,
                    });
                }
                id
            }
        };
        let full = match vault.role {
            VaultRole::Owner => next.active_count(VaultRole::Owner) >= MAX_OWNED_VAULTS,
            VaultRole::Guardian => {
                let reserved = usize::from(!next.has_active_pins(&holder));
                next.guarded_in_use() + 1 - reserved > MAX_GUARDED_VAULTS
            }
        };
        if full {
            return Err(match vault.role {
                VaultRole::Owner => BookError::OwnedFull,
                VaultRole::Guardian => BookError::GuardingFull,
            });
        }
        if let Some(e) = next.entry(&holder)
            && (e.pairing.params.chain_id != config.chain_id
                || e.pairing.params.cooldown_secs != config.cooldown_secs)
        {
            return Err(BookError::Mismatch);
        }
        next.pins.push(Pin {
            pairing: holder,
            vault: pin,
            state: PinState::Checked,
        });
        Ok(Recovered {
            book: next.checked()?,
            reserve_account_zero,
            pinned: true,
        })
    }

    /// This persona stops recognising `vault`; the chain is not touched. The pin stays as
    /// inactive, so a guardian can still return its gas reserve.
    ///
    /// # Errors
    ///
    /// `NotPaired` without an active pin for `vault`.
    pub fn forget(&self, vault: VaultKey) -> Result<Self, BookError> {
        if self.active_pin(vault).is_none() {
            return Err(BookError::NotPaired);
        }
        let mut next = self.clone();
        next.set_state(
            vault,
            PinState::Inactive {
                successor: Address::ZERO,
            },
        );
        next.staged.retain(|s| s.vault != vault);
        next.retire_idle();
        next.prune_inactive();
        next.checked()
    }

    /// The setup failed or was abandoned: an owner's unchecked pin and plan salt go, and so do
    /// pairings that never got a vault, which frees what a guardian reserved for them. A
    /// checked pin never goes.
    #[must_use]
    pub fn abandon(&self) -> Self {
        let mut next = self.clone();
        let owned_provisional: Vec<VaultKey> = next
            .pins
            .iter()
            .filter(|p| {
                p.state == PinState::Provisional && self.role_of_pin(p) == Some(VaultRole::Owner)
            })
            .map(Pin::key)
            .collect();
        next.pins.retain(|p| {
            !(p.state == PinState::Provisional && owned_provisional.contains(&p.key()))
        });
        for e in &mut next.pairings {
            e.plan_salt = None;
        }
        let pinless: Vec<PairingId> = next
            .pairings
            .iter()
            .filter(|e| !next.has_pins(&e.pairing.id))
            .map(|e| e.pairing.id)
            .collect();
        next.pairings.retain(|e| !pinless.contains(&e.pairing.id));
        next
    }

    /// The guardian's own name for an owner, kept on this phone only.
    ///
    /// # Errors
    ///
    /// `NotPaired` for an unknown pairing, `WrongState` on an owner pairing, `Mismatch` for a
    /// name that is not plain text.
    pub fn renamed(&self, pairing: &PairingId, name: &str) -> Result<Self, BookError> {
        if !owner_name_is_plain(name) {
            return Err(BookError::Mismatch);
        }
        let mut next = self.clone();
        let entry = next
            .pairings
            .iter_mut()
            .find(|e| e.pairing.id == *pairing)
            .ok_or(BookError::NotPaired)?;
        if entry.pairing.role != VaultRole::Guardian {
            return Err(BookError::WrongState);
        }
        entry.pairing.owner_name = name.to_owned();
        next.checked()
    }

    fn stage(
        &self,
        vault: VaultKey,
        current: VaultPin,
        replacement: VaultPin,
        successor: Option<BookPairing>,
        safe_nonce: U256,
    ) -> Result<Self, BookError> {
        if replacement.chain_id != current.chain_id
            || replacement.safe != current.safe
            || replacement.delay != current.delay
            || replacement.owner != current.owner
            || replacement.guardian == current.guardian
            || replacement.guardian.is_zero()
        {
            return Err(BookError::Mismatch);
        }
        let attempt = Attempt {
            pin: replacement,
            successor,
            cosigned: false,
        };
        let mut next = self.clone();
        let earlier = next
            .staged
            .iter()
            .position(|s| s.vault == vault && s.safe_nonce == Some(safe_nonce));
        match earlier {
            None => {
                next.staged.retain(|s| s.vault != vault);
                next.staged.push(Staged {
                    vault,
                    safe_nonce: Some(safe_nonce),
                    attempts: vec![attempt],
                });
            }
            Some(at) => {
                let staged = next.staged.get_mut(at).ok_or(BookError::NotPaired)?;
                staged
                    .attempts
                    .retain(|a| a.pin.canceller != replacement.canceller);
                if staged.attempts.len() >= MAX_ATTEMPTS {
                    return Err(BookError::AttemptsExhausted);
                }
                staged.attempts.push(attempt);
            }
        }
        next.checked()
    }

    fn checked_pin_with_role(
        &self,
        vault: VaultKey,
        role: VaultRole,
    ) -> Result<(VaultPin, &Entry), BookError> {
        let pin = self.active_pin(vault).ok_or(BookError::NotPaired)?;
        let entry = self.entry(&pin.pairing).ok_or(BookError::NotPaired)?;
        if pin.state != PinState::Checked || entry.pairing.role != role {
            return Err(BookError::NotPaired);
        }
        Ok((pin.vault, entry))
    }

    /// Validates the book before it is handed out: every transition ends here, so a rule a
    /// transition missed fails it instead of reaching storage.
    fn checked(self) -> Result<Self, BookError> {
        if codec::rules_hold(&self) {
            Ok(self)
        } else {
            Err(BookError::WrongState)
        }
    }

    fn entry(&self, id: &PairingId) -> Option<&Entry> {
        self.pairings.iter().find(|e| e.pairing.id == *id)
    }

    fn active_entry(&self, id: &PairingId) -> Result<&Entry, BookError> {
        self.entry(id)
            .filter(|e| !e.retired)
            .ok_or(BookError::NotPaired)
    }

    fn active_entry_with(&self, role: VaultRole, peer: Address) -> Option<&Entry> {
        self.pairings
            .iter()
            .find(|e| !e.retired && e.pairing.role == role && e.pairing.peer == peer)
    }

    fn active_pin(&self, vault: VaultKey) -> Option<&Pin> {
        self.pins.iter().find(|pin| pin.is_active_for(vault))
    }

    fn role_of_pin(&self, pin: &Pin) -> Option<VaultRole> {
        self.entry(&pin.pairing).map(|e| e.pairing.role)
    }

    fn active_with_role(&self, role: VaultRole) -> impl Iterator<Item = VaultPin> + '_ {
        self.pins
            .iter()
            .filter(move |pin| pin.state.is_active() && self.role_of_pin(pin) == Some(role))
            .map(|pin| pin.vault)
    }

    fn active_count(&self, role: VaultRole) -> usize {
        self.active_with_role(role).count()
    }

    fn checked_count(&self, role: VaultRole) -> usize {
        self.pins
            .iter()
            .filter(|pin| pin.state == PinState::Checked && self.role_of_pin(pin) == Some(role))
            .count()
    }

    fn has_pins(&self, id: &PairingId) -> bool {
        self.pins.iter().any(|pin| pin.pairing == *id)
    }

    fn has_active_pins(&self, id: &PairingId) -> bool {
        self.pins
            .iter()
            .any(|pin| pin.pairing == *id && pin.state.is_active())
    }

    /// Guarded slots taken: every active guarded pin, and one for each guardian pairing still
    /// waiting for its first vault, so a full guardian refuses before an owner can deploy.
    fn guarded_in_use(&self) -> usize {
        let waiting = self
            .pairings
            .iter()
            .filter(|e| {
                e.pairing.role == VaultRole::Guardian
                    && !e.retired
                    && !self.has_active_pins(&e.pairing.id)
            })
            .count();
        self.active_count(VaultRole::Guardian) + waiting
    }

    fn uses_tree_index(&self, index: u8) -> bool {
        self.pairings.iter().any(|e| {
            matches!(
                e.pairing.key,
                PairKey::Guardian {
                    key: GuardianKey::Tree { index: used },
                    ..
                } if used == index
            )
        })
    }

    fn set_state(&mut self, vault: VaultKey, state: PinState) {
        if let Some(pin) = self.pins.iter_mut().find(|pin| pin.is_active_for(vault)) {
            pin.state = state;
        }
    }

    /// A pairing whose pins have all gone inactive is retired: it stays only for those pins.
    fn retire_idle(&mut self) {
        let idle: Vec<PairingId> = self
            .pairings
            .iter()
            .filter(|e| self.has_pins(&e.pairing.id) && !self.has_active_pins(&e.pairing.id))
            .map(|e| e.pairing.id)
            .collect();
        for e in &mut self.pairings {
            if idle.contains(&e.pairing.id) {
                e.retired = true;
                e.plan_salt = None;
            }
        }
    }

    /// Keeps the newest [`MAX_INACTIVE_PINS`] inactive pins and drops retired pairings left
    /// with none.
    fn prune_inactive(&mut self) {
        let inactive = self.pins.iter().filter(|p| !p.state.is_active()).count();
        let mut excess = inactive.saturating_sub(MAX_INACTIVE_PINS);
        self.pins.retain(|p| {
            if excess > 0 && !p.state.is_active() {
                excess -= 1;
                false
            } else {
                true
            }
        });
        let pins = &self.pins;
        self.pairings
            .retain(|e| !e.retired || pins.iter().any(|p| p.pairing == e.pairing.id));
    }
}
