//! Pairing two phones, so that each ends up with a checked copy of the other's account and of
//! the vault parameters they agreed on.
//!
//! The phones see each other only through three QR codes shown in turn, which anyone who can
//! see the screens can read or replace. What makes the exchange safe is the order and a code
//! the two users compare by eye:
//!
//! 1. The main phone commits to its key, a random nonce, its label and the parameters by
//!    showing their hash. It cannot change any of them afterwards.
//! 2. The guardian phone scans the commit and answers with its own key, nonce and label,
//!    signed with its account key over the commit it saw. The signature proves the phone holds
//!    the key, and because it covers the commit it cannot be replayed into another session.
//! 3. The main phone reveals what it committed to, signed the same way over everything both
//!    phones have contributed. The guardian checks the reveal against the commit.
//! 4. Both phones hash the same transcript into a six-digit code. The users compare the two
//!    codes. An attacker who replaced a key or the parameters on the way would have to get a
//!    matching code, and the commit forced the main phone's side of it before the guardian's
//!    nonce existed, so the best guess is one in a million per attempt.
//!
//! The state machine here does no I/O and keeps no clock: every call that depends on time
//! takes `now`. Any error, wrong order or timeout discards the session for good.

#[cfg(feature = "signer")]
mod book;
mod exchange;
mod frame;

use alloy_primitives::{Address, keccak256};
use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
use sha2::{Digest, Sha256};

#[cfg(feature = "signer")]
pub use book::{
    BOOK_VERSION, BookError, BookPairing, BookView, DelayReads, GUARDIAN_KEYS, GuardianKey,
    MAX_ATTEMPTS, MAX_GUARDED_VAULTS, MAX_INACTIVE_PINS, MAX_OWNED_VAULTS, OWNER_ACCOUNTS, PairKey,
    PairingBook, PairingId, PinState, Recovered, RecoveredVault, ReleaseTicket, SlotPlan,
    SuccessorView, VAULT_SLOTS, VaultKey, VaultPin, VaultRole, VaultSlot, VaultView,
    check_not_self, holds_own_key,
};
pub use exchange::{
    ReleaseRequest, release_reply, release_request, verify_release_reply, verify_release_request,
};
pub use frame::{
    Frame, FrameError, MAX_CALL_DATA, MAX_PART_LEN, MAX_PARTS, MAX_PAYLOAD, REQUEST_LIFETIME_SECS,
    VaultMove, frame_decode, frame_decode_at, frame_encode,
};

use crate::vault::{COOLDOWNS_SECS, DELAY_EXPIRATION_SECS, VaultParams, chain_pins};

/// How long a pairing may take from the moment it begins.
pub const PAIRING_TIMEOUT_SECS: u64 = 300;
/// Longest label, in UTF-8 bytes.
pub const MAX_LABEL_BYTES: usize = 24;
/// Longest name an owner gives itself for its guardian, in characters as a person counts them.
pub const MAX_OWNER_NAME_CHARS: usize = 32;
/// The same limit in UTF-8 bytes, so a name cannot make a frame too large for one QR code.
pub const MAX_OWNER_NAME_BYTES: usize = 128;

const COMMIT_DOMAIN: &[u8] = b"VIGIL-PAIR-COMMIT-V1";
const CODE_DOMAIN: &[u8] = b"VIGIL-PAIR-SAS-V1";
const STATEMENT_DOMAIN: &[u8] = b"VIGIL-PAIR-STATEMENT-V1";
const PLAN_DOMAIN: &[u8] = b"VIGIL-PAIR-PLAN-V1";
const MOVE_DOMAIN: &[u8] = b"VIGIL-PAIR-MOVE-V1";
const VAULT_CODE_DOMAIN: &[u8] = b"VIGIL-PAIR-VAULT-CODE-V1";
const SALT_LEN: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PairRole {
    Main,
    Guardian,
}

impl PairRole {
    pub(crate) const fn code(self) -> u8 {
        match self {
            Self::Main => 0,
            Self::Guardian => 1,
        }
    }

    pub(crate) const fn from_code(code: u8) -> Option<Self> {
        match code {
            0 => Some(Self::Main),
            1 => Some(Self::Guardian),
            _ => None,
        }
    }
}

/// What the two phones agree to build: the chain, how long a withdrawal waits, and how long
/// it stays executable after that.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PairParams {
    pub chain_id: u64,
    pub cooldown_secs: u32,
    pub expiration_secs: u32,
}

impl PairParams {
    pub(crate) fn to_bytes(self) -> [u8; 16] {
        let mut out = [0u8; 16];
        let (chain, rest) = out.split_at_mut(8);
        let (cooldown, expiration) = rest.split_at_mut(4);
        chain.copy_from_slice(&self.chain_id.to_be_bytes());
        cooldown.copy_from_slice(&self.cooldown_secs.to_be_bytes());
        expiration.copy_from_slice(&self.expiration_secs.to_be_bytes());
        out
    }

    pub(crate) fn from_bytes(bytes: &[u8; 16]) -> Self {
        let (chain, rest) = bytes.split_at(8);
        let (cooldown, expiration) = rest.split_at(4);
        Self {
            chain_id: u64::from_be_bytes(chain.try_into().unwrap_or_default()),
            cooldown_secs: u32::from_be_bytes(cooldown.try_into().unwrap_or_default()),
            expiration_secs: u32::from_be_bytes(expiration.try_into().unwrap_or_default()),
        }
    }

    /// The vault rules, so a pairing can never agree on something the vault would refuse.
    fn check(self) -> Result<(), PairError> {
        if chain_pins(self.chain_id).is_none()
            || !COOLDOWNS_SECS.contains(&self.cooldown_secs)
            || self.expiration_secs != DELAY_EXPIRATION_SECS
        {
            return Err(PairError::BadParams);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum PairError {
    #[error("this phone cannot take this part in a pairing")]
    NotAvailable,
    #[error("the frame is not the one expected at this step")]
    WrongOrder,
    #[error("the pairing took too long")]
    Expired,
    #[error("the pairing was cancelled or has failed")]
    Failed,
    #[error("the label must be 1 to 24 bytes of plain text")]
    BadLabel,
    #[error("the name must be plain text of at most 32 characters")]
    BadName,
    #[error("the vault settings are not allowed")]
    BadParams,
    #[error("the other phone shows the same account as this one")]
    SameKey,
    #[error("the other phone's frame is not valid")]
    BadFrame,
    #[error("the reveal does not match what the main phone committed to")]
    CommitMismatch,
    #[error("the other phone's signature does not match its key")]
    BadSignature,
    #[error("the system random source failed")]
    Randomness,
}

/// What a pairing leaves behind once both users have confirmed the code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairedRecord {
    pub role: PairRole,
    pub own: Address,
    pub peer: Address,
    pub peer_pubkey: [u8; 33],
    pub peer_label: String,
    /// What the owner asked its guardian to call it. Untrusted text, checked like a label and
    /// bound into the transcript; empty when the owner gave none.
    pub owner_name: String,
    pub params: PairParams,
    pub created_at: u64,
    /// A hash of everything both phones contributed. Both ends hold the same value, and a vault
    /// plan is signed over it, so a plan belongs to this pairing and no other.
    pub transcript: [u8; 32],
}

/// The account key of this phone, as far as a pairing needs it. Signing here covers only the
/// statements this module builds, each under its own domain, so the key can never be made to
/// sign a transaction or a typed-data digest through it.
pub trait PairSigner {
    /// Compressed SEC1 public key.
    fn public_key(&self) -> Result<[u8; 33], PairError>;
    /// `r || s || v` over `digest`, with `v` of 27 or 28 and a low `s`.
    fn sign(&self, digest: &[u8; 32]) -> Result<[u8; 65], PairError>;
}

/// A character that does not show, or changes how the text around it shows.
fn hidden(c: char) -> bool {
    c.is_control()
        || matches!(c,
                '\u{00ad}' | '\u{061c}' | '\u{180e}' | '\u{200b}'..='\u{200f}'
                | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'
                | '\u{fff9}'..='\u{fffb}'
                // Characters that render as nothing or as a blank: Unicode's default
                // ignorable set, the Hangul fillers, variation selectors, tag characters and
                // the braille blank.
                | '\u{034f}' | '\u{115f}'..='\u{1160}' | '\u{17b4}'..='\u{17b5}'
                | '\u{180b}'..='\u{180f}' | '\u{2800}' | '\u{3164}'
                | '\u{fe00}'..='\u{fe0f}' | '\u{ffa0}' | '\u{1bca0}'..='\u{1bca3}'
                | '\u{1d173}'..='\u{1d17a}' | '\u{e0000}'..='\u{e0fff}')
}

/// Plain text a person can read and that cannot hide anything: 1 to 24 bytes, no control or
/// invisible formatting characters, no leading or trailing space.
pub(crate) fn label_is_plain(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= MAX_LABEL_BYTES
        && label.trim() == label
        && !label.chars().any(hidden)
}

/// An owner name: empty, or plain text as a label is, already in composed form so two
/// spellings of one name cannot look alike and differ, and at most 32 characters as a person
/// counts them. A combining mark counts with the letter it sits on.
pub(crate) fn owner_name_is_plain(name: &str) -> bool {
    use unicode_normalization::char::is_combining_mark;
    if name.is_empty() {
        return true;
    }
    let shown = name.chars().filter(|c| !is_combining_mark(*c)).count();
    name.len() <= MAX_OWNER_NAME_BYTES
        && shown <= MAX_OWNER_NAME_CHARS
        && name.trim() == name
        && !name.chars().any(hidden)
        && !name.starts_with(is_combining_mark)
        && unicode_normalization::is_nfc(name)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    /// Main: nothing shown yet. Guardian: waiting for the commit.
    Start,
    /// Main: the commit is on screen. Guardian: the commit is held, the answer is on screen.
    Committed,
    /// Everything is checked and the code can be shown.
    Matched,
    Done,
    Failed,
}

struct Peer {
    pubkey: [u8; 33],
    nonce: [u8; 16],
    label: String,
}

/// What the main phone's reveal says besides its key.
struct Revealed {
    nonce: [u8; 16],
    label: String,
    owner_name: String,
    params: PairParams,
}

pub struct Pairing {
    role: PairRole,
    own_pubkey: [u8; 33],
    own_nonce: [u8; 16],
    own_label: String,
    /// Chosen by the main phone, learnt by the guardian from the reveal.
    owner_name: String,
    started_at: u64,
    step: Step,
    /// Chosen by the main phone, learnt by the guardian from the reveal.
    params: Option<PairParams>,
    commit: Option<[u8; 32]>,
    peer: Option<Peer>,
}

fn random_nonce() -> Result<[u8; 16], PairError> {
    let mut nonce = [0u8; 16];
    getrandom::fill(&mut nonce).map_err(|_| PairError::Randomness)?;
    Ok(nonce)
}

fn address_of(pubkey: &[u8; 33]) -> Option<Address> {
    let key = VerifyingKey::from_sec1_bytes(pubkey).ok()?;
    let point = key.to_sec1_point(false);
    Some(Address::from_word(keccak256(point.as_bytes().get(1..)?)))
}

fn commitment(
    pubkey: &[u8; 33],
    nonce: &[u8; 16],
    label: &str,
    owner_name: &str,
    params: PairParams,
) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update(COMMIT_DOMAIN);
    hash.update(pubkey);
    hash.update(nonce);
    hash.update(length_prefixed(label));
    hash.update(length_prefixed(owner_name));
    hash.update(params.to_bytes());
    hash.finalize().into()
}

/// A length first, so two labels side by side can never be read as two others.
fn length_prefixed(label: &str) -> Vec<u8> {
    let mut out = vec![u8::try_from(label.len()).unwrap_or(u8::MAX)];
    out.extend_from_slice(label.as_bytes());
    out
}

/// What the guardian signs: its own contribution, tied to the commit it answers.
fn guardian_statement(commit: &[u8; 32], peer: &Peer) -> [u8; 32] {
    let mut data = STATEMENT_DOMAIN.to_vec();
    data.push(PairRole::Guardian.code());
    data.extend_from_slice(commit);
    data.extend_from_slice(&peer.pubkey);
    data.extend_from_slice(&peer.nonce);
    data.extend_from_slice(&length_prefixed(&peer.label));
    keccak256(data).0
}

/// What the main phone signs: everything both phones have contributed and the parameters.
fn main_statement(
    commit: &[u8; 32],
    main: &Peer,
    owner_name: &str,
    params: PairParams,
    guardian: &Peer,
) -> [u8; 32] {
    let mut data = STATEMENT_DOMAIN.to_vec();
    data.push(PairRole::Main.code());
    data.extend_from_slice(commit);
    data.extend_from_slice(&main.pubkey);
    data.extend_from_slice(&main.nonce);
    data.extend_from_slice(&length_prefixed(&main.label));
    data.extend_from_slice(&length_prefixed(owner_name));
    data.extend_from_slice(&params.to_bytes());
    data.extend_from_slice(&guardian_statement(commit, guardian));
    keccak256(data).0
}

/// What the main phone signs for a vault plan: the pairing it belongs to and every field the
/// guardian will build the vault from.
fn plan_statement(transcript: &[u8; 32], params: &VaultParams) -> [u8; 32] {
    let mut data = PLAN_DOMAIN.to_vec();
    data.extend_from_slice(transcript);
    data.extend_from_slice(&params.chain_id.to_be_bytes());
    data.extend_from_slice(params.owner.as_slice());
    data.extend_from_slice(params.guardian.as_slice());
    data.extend_from_slice(&params.cooldown_secs.to_be_bytes());
    data.extend_from_slice(&params.salt);
    keccak256(data).0
}

/// The vault plan the main phone shows the guardian. Everything but the salt comes from the
/// pairing record, so the caller cannot name a guardian, owner, network or delay of its own.
///
/// # Errors
///
/// `NotAvailable` on the guardian's record or when `signer` is not the account this record was
/// made for, `BadParams` for a salt that is not 32 bytes.
pub fn plan_frame(
    signer: &dyn PairSigner,
    record: &PairedRecord,
    salt: &[u8],
) -> Result<Frame, PairError> {
    if record.role != PairRole::Main {
        return Err(PairError::NotAvailable);
    }
    if salt.len() != SALT_LEN {
        return Err(PairError::BadParams);
    }
    let own = address_of(&signer.public_key()?).ok_or(PairError::BadFrame)?;
    if own != record.own {
        return Err(PairError::NotAvailable);
    }
    let params = VaultParams {
        chain_id: record.params.chain_id,
        owner: record.own,
        guardian: record.peer,
        cooldown_secs: record.params.cooldown_secs,
        salt: salt.to_vec(),
    };
    let signature = signer.sign(&plan_statement(&record.transcript, &params))?;
    Ok(Frame::VaultPlan { params, signature })
}

/// The vault parameters of a plan frame, if the main phone this guardian paired with signed
/// them over this pairing. A plan from an earlier pairing, with a changed field or signed by
/// another key does not verify.
///
/// # Errors
///
/// `NotAvailable` on the main phone's record, `BadFrame` for any other kind of frame,
/// `BadSignature` when the signature does not match.
pub fn verify_plan(record: &PairedRecord, frame: &Frame) -> Result<VaultParams, PairError> {
    if record.role != PairRole::Guardian {
        return Err(PairError::NotAvailable);
    }
    let Frame::VaultPlan { params, signature } = frame else {
        return Err(PairError::BadFrame);
    };
    if !signed_by(
        &record.peer_pubkey,
        &plan_statement(&record.transcript, params),
        signature,
    ) {
        return Err(PairError::BadSignature);
    }
    // A genuine signature only proves the main phone wrote the plan; the plan must also be the
    // vault both users agreed on, with this phone as its guardian.
    if params.guardian != record.own
        || params.owner != record.peer
        || params.chain_id != record.params.chain_id
        || params.cooldown_secs != record.params.cooldown_secs
    {
        return Err(PairError::BadParams);
    }
    Ok(params.clone())
}

/// What the main phone signs for a vault it hands to a new guardian: the pairing it belongs to and
/// every address the guardian will pin.
fn move_statement(transcript: &[u8; 32], moved: &VaultMove) -> [u8; 32] {
    vault_statement(MOVE_DOMAIN, transcript, moved)
}

fn vault_statement(domain: &[u8], transcript: &[u8; 32], moved: &VaultMove) -> [u8; 32] {
    let mut data = domain.to_vec();
    data.extend_from_slice(transcript);
    data.extend_from_slice(&moved.chain_id.to_be_bytes());
    for address in [
        moved.safe,
        moved.delay,
        moved.canceller,
        moved.owner,
        moved.guardian,
    ] {
        data.extend_from_slice(address.as_slice());
    }
    keccak256(data).0
}

/// The frame that hands a vault to the guardian paired for it, after the guardian was replaced.
/// The owner, the guardian and the network come from the pairing record, so the caller names only
/// the three contracts, which the signer takes from the pin it stored.
///
/// # Errors
///
/// `NotAvailable` on the guardian's record or when `signer` is not the account this record was
/// made for.
pub fn move_frame(
    signer: &dyn PairSigner,
    record: &PairedRecord,
    safe: Address,
    delay: Address,
    canceller: Address,
) -> Result<Frame, PairError> {
    if record.role != PairRole::Main {
        return Err(PairError::NotAvailable);
    }
    let own = address_of(&signer.public_key()?).ok_or(PairError::BadFrame)?;
    if own != record.own {
        return Err(PairError::NotAvailable);
    }
    let moved = VaultMove {
        chain_id: record.params.chain_id,
        safe,
        delay,
        canceller,
        owner: record.own,
        guardian: record.peer,
    };
    let signature = signer.sign(&move_statement(&record.transcript, &moved))?;
    Ok(Frame::VaultMove { moved, signature })
}

/// The vault in a move frame, if the main phone this guardian paired with signed it over this
/// pairing and it names this guardian as the vault's guardian. The caller still checks the chain.
///
/// # Errors
///
/// `NotAvailable` on the main phone's record, `BadFrame` for any other kind of frame,
/// `BadSignature` when the signature does not match, `BadParams` when the vault is not between
/// this guardian and the main phone it paired with, on the network they agreed on.
pub fn verify_move(record: &PairedRecord, frame: &Frame) -> Result<VaultMove, PairError> {
    if record.role != PairRole::Guardian {
        return Err(PairError::NotAvailable);
    }
    let Frame::VaultMove { moved, signature } = frame else {
        return Err(PairError::BadFrame);
    };
    if !signed_by(
        &record.peer_pubkey,
        &move_statement(&record.transcript, moved),
        signature,
    ) {
        return Err(PairError::BadSignature);
    }
    if moved.guardian != record.own
        || moved.owner != record.peer
        || moved.chain_id != record.params.chain_id
    {
        return Err(PairError::BadParams);
    }
    Ok(*moved)
}

/// The vault code a guardian shows for a vault it guards, so it can find the vault again after
/// a restore. It has the shape of a move frame but a statement of its own, so
/// [`verify_move`] never accepts it: on restore only the vault it names is read, and the chain
/// and the guardian words decide whether this phone guards it.
///
/// # Errors
///
/// `NotAvailable` on the main phone's record or for a key that is not this guardian's,
/// `BadParams` for a vault that is not between the two ends of the pairing on its network.
pub fn vault_code_frame(
    signer: &dyn PairSigner,
    record: &PairedRecord,
    vault: VaultMove,
) -> Result<Frame, PairError> {
    if record.role != PairRole::Guardian {
        return Err(PairError::NotAvailable);
    }
    let own = address_of(&signer.public_key()?).ok_or(PairError::BadFrame)?;
    if own != record.own {
        return Err(PairError::NotAvailable);
    }
    if vault.guardian != record.own
        || vault.owner != record.peer
        || vault.chain_id != record.params.chain_id
    {
        return Err(PairError::BadParams);
    }
    let signature = signer.sign(&vault_statement(
        VAULT_CODE_DOMAIN,
        &record.transcript,
        &vault,
    ))?;
    Ok(Frame::VaultMove {
        moved: vault,
        signature,
    })
}

/// The six digits both users compare, from the whole transcript.
fn code_of(main: &Peer, guardian: &Peer, owner_name: &str, params: PairParams) -> String {
    let mut hash = Sha256::new();
    hash.update(CODE_DOMAIN);
    hash.update(main.pubkey);
    hash.update(guardian.pubkey);
    hash.update(main.nonce);
    hash.update(guardian.nonce);
    hash.update(length_prefixed(&main.label));
    hash.update(length_prefixed(&guardian.label));
    hash.update(length_prefixed(owner_name));
    hash.update(params.to_bytes());
    let digest = hash.finalize();
    let head: [u8; 8] = digest
        .get(..8)
        .and_then(|bytes| bytes.try_into().ok())
        .unwrap_or_default();
    format!("{:06}", u64::from_be_bytes(head) % 1_000_000)
}

/// True when `signature` over `digest` recovers to the account of `pubkey`. A high `s` is the
/// same signature written another way and is refused so a frame has one valid form.
fn signed_by(pubkey: &[u8; 33], digest: &[u8; 32], signature: &[u8; 65]) -> bool {
    let Some(expected) = address_of(pubkey) else {
        return false;
    };
    let (rs, v) = signature.split_at(64);
    let Some(recovery) = v
        .first()
        .and_then(|v| v.checked_sub(27))
        .and_then(RecoveryId::from_byte)
    else {
        return false;
    };
    let Ok(parsed) = Signature::from_slice(rs) else {
        return false;
    };
    if parsed.normalize_s() != parsed {
        return false;
    }
    let Ok(key) = VerifyingKey::recover_from_prehash(digest, &parsed, recovery) else {
        return false;
    };
    let point = key.to_sec1_point(false);
    point
        .as_bytes()
        .get(1..)
        .is_some_and(|coordinates| Address::from_word(keccak256(coordinates)) == expected)
}

/// Equal contents, without stopping at the first difference.
fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

impl Pairing {
    /// The main phone's side. `owner_name` is what the guardian will call this owner, and
    /// `params` are what the vault will be built with.
    ///
    /// # Errors
    ///
    /// `BadLabel`, `BadName` or `BadParams` for input the other phone would refuse,
    /// `Randomness` if the system cannot supply a nonce.
    pub fn begin_main(
        signer: &dyn PairSigner,
        label: &str,
        owner_name: &str,
        params: PairParams,
        now: u64,
    ) -> Result<Self, PairError> {
        params.check()?;
        if !owner_name_is_plain(owner_name) {
            return Err(PairError::BadName);
        }
        let mut pairing = Self::begin(PairRole::Main, signer, label, Some(params), now)?;
        pairing.owner_name = owner_name.to_owned();
        pairing.commit = Some(commitment(
            &pairing.own_pubkey,
            &pairing.own_nonce,
            label,
            owner_name,
            params,
        ));
        Ok(pairing)
    }

    /// The guardian phone's side. The parameters come from the main phone.
    ///
    /// # Errors
    ///
    /// `BadLabel` for a label the other phone would refuse, `Randomness` if the system cannot
    /// supply a nonce.
    pub fn begin_guardian(
        signer: &dyn PairSigner,
        label: &str,
        now: u64,
    ) -> Result<Self, PairError> {
        Self::begin(PairRole::Guardian, signer, label, None, now)
    }

    fn begin(
        role: PairRole,
        signer: &dyn PairSigner,
        label: &str,
        params: Option<PairParams>,
        now: u64,
    ) -> Result<Self, PairError> {
        if !label_is_plain(label) {
            return Err(PairError::BadLabel);
        }
        let own_pubkey = signer.public_key()?;
        address_of(&own_pubkey).ok_or(PairError::BadFrame)?;
        let own_nonce = random_nonce()?;
        Ok(Self {
            role,
            own_pubkey,
            own_nonce,
            own_label: label.to_owned(),
            owner_name: String::new(),
            started_at: now,
            step: Step::Start,
            params,
            commit: None,
            peer: None,
        })
    }

    pub fn role(&self) -> PairRole {
        self.role
    }

    fn fail<T>(&mut self, error: PairError) -> Result<T, PairError> {
        self.step = Step::Failed;
        Err(error)
    }

    /// A late call ends the session, whatever it was for.
    fn alive(&mut self, now: u64) -> Result<(), PairError> {
        if self.step == Step::Failed {
            return Err(PairError::Failed);
        }
        if now.saturating_sub(self.started_at) > PAIRING_TIMEOUT_SECS {
            return self.fail(PairError::Expired);
        }
        Ok(())
    }

    fn own(&self) -> Peer {
        Peer {
            pubkey: self.own_pubkey,
            nonce: self.own_nonce,
            label: self.own_label.clone(),
        }
    }

    /// The frame to show next. It can be asked for again while that step lasts, and is the
    /// same each time.
    ///
    /// # Errors
    ///
    /// `WrongOrder` when there is nothing to show at this step, `Expired` or `Failed`.
    pub fn frame(&mut self, signer: &dyn PairSigner, now: u64) -> Result<Frame, PairError> {
        self.alive(now)?;
        // Another account's signature would make the other phone refuse this one for no reason
        // it could show; say so here instead.
        if !same_bytes(&signer.public_key()?, &self.own_pubkey) {
            return self.fail(PairError::NotAvailable);
        }
        match (self.role, self.step) {
            (PairRole::Main, Step::Start | Step::Committed) => {
                // The commit stays on screen until the guardian's answer arrives.
                self.step = Step::Committed;
                let commit = self.commit.ok_or(PairError::Failed)?;
                Ok(Frame::PairCommit { commit })
            }
            (PairRole::Main, Step::Matched) => {
                let (commit, params, guardian) = (
                    self.commit.ok_or(PairError::Failed)?,
                    self.params.ok_or(PairError::Failed)?,
                    self.peer.as_ref().ok_or(PairError::Failed)?,
                );
                let digest =
                    main_statement(&commit, &self.own(), &self.owner_name, params, guardian);
                Ok(Frame::PairReveal {
                    pubkey: self.own_pubkey,
                    nonce: self.own_nonce,
                    label: self.own_label.clone(),
                    owner_name: self.owner_name.clone(),
                    params,
                    signature: signer.sign(&digest)?,
                })
            }
            (PairRole::Guardian, Step::Committed) => {
                let commit = self.commit.ok_or(PairError::Failed)?;
                let digest = guardian_statement(&commit, &self.own());
                Ok(Frame::PairGuardian {
                    pubkey: self.own_pubkey,
                    nonce: self.own_nonce,
                    label: self.own_label.clone(),
                    signature: signer.sign(&digest)?,
                })
            }
            _ => self.fail(PairError::WrongOrder),
        }
    }

    /// Takes the other phone's frame. Only the one expected next is accepted, once.
    ///
    /// # Errors
    ///
    /// The first check that fails; the session is discarded.
    pub fn accept(&mut self, frame: Frame, now: u64) -> Result<(), PairError> {
        self.alive(now)?;
        let outcome = match (self.role, self.step, frame) {
            (PairRole::Guardian, Step::Start, Frame::PairCommit { commit }) => {
                self.commit = Some(commit);
                self.step = Step::Committed;
                Ok(())
            }
            (
                PairRole::Main,
                Step::Committed,
                Frame::PairGuardian {
                    pubkey,
                    nonce,
                    label,
                    signature,
                },
            ) => self.take_guardian(pubkey, nonce, label, &signature),
            (
                PairRole::Guardian,
                Step::Committed,
                Frame::PairReveal {
                    pubkey,
                    nonce,
                    label,
                    owner_name,
                    params,
                    signature,
                },
            ) => self.take_reveal(
                pubkey,
                Revealed {
                    nonce,
                    label,
                    owner_name,
                    params,
                },
                &signature,
            ),
            _ => Err(PairError::WrongOrder),
        };
        match outcome {
            Ok(()) => Ok(()),
            Err(error) => self.fail(error),
        }
    }

    fn check_peer(&self, pubkey: &[u8; 33], label: &str) -> Result<(), PairError> {
        if !label_is_plain(label) {
            return Err(PairError::BadLabel);
        }
        address_of(pubkey).ok_or(PairError::BadFrame)?;
        if same_bytes(pubkey, &self.own_pubkey) {
            return Err(PairError::SameKey);
        }
        Ok(())
    }

    fn take_guardian(
        &mut self,
        pubkey: [u8; 33],
        nonce: [u8; 16],
        label: String,
        signature: &[u8; 65],
    ) -> Result<(), PairError> {
        self.check_peer(&pubkey, &label)?;
        let commit = self.commit.ok_or(PairError::Failed)?;
        let peer = Peer {
            pubkey,
            nonce,
            label,
        };
        if !signed_by(&pubkey, &guardian_statement(&commit, &peer), signature) {
            return Err(PairError::BadSignature);
        }
        self.peer = Some(peer);
        self.step = Step::Matched;
        Ok(())
    }

    fn take_reveal(
        &mut self,
        pubkey: [u8; 33],
        revealed: Revealed,
        signature: &[u8; 65],
    ) -> Result<(), PairError> {
        let Revealed {
            nonce,
            label,
            owner_name,
            params,
        } = revealed;
        self.check_peer(&pubkey, &label)?;
        if !owner_name_is_plain(&owner_name) {
            return Err(PairError::BadName);
        }
        params.check()?;
        let held = self.commit.ok_or(PairError::Failed)?;
        let expected = commitment(&pubkey, &nonce, &label, &owner_name, params);
        if !same_bytes(&held, &expected) {
            return Err(PairError::CommitMismatch);
        }
        let main = Peer {
            pubkey,
            nonce,
            label,
        };
        let digest = main_statement(&held, &main, &owner_name, params, &self.own());
        if !signed_by(&pubkey, &digest, signature) {
            return Err(PairError::BadSignature);
        }
        self.params = Some(params);
        self.owner_name = owner_name;
        self.peer = Some(main);
        self.step = Step::Matched;
        Ok(())
    }

    /// Six digits, once the other phone's frames have checked out. Both phones show the same.
    ///
    /// # Errors
    ///
    /// `WrongOrder` before that point, `Expired` or `Failed`.
    pub fn code(&mut self, now: u64) -> Result<String, PairError> {
        self.alive(now)?;
        if self.step != Step::Matched {
            return Err(PairError::WrongOrder);
        }
        let (peer, params) = (
            self.peer.as_ref().ok_or(PairError::Failed)?,
            self.params.ok_or(PairError::Failed)?,
        );
        Ok(match self.role {
            PairRole::Main => code_of(&self.own(), peer, &self.owner_name, params),
            PairRole::Guardian => code_of(peer, &self.own(), &self.owner_name, params),
        })
    }

    /// The user's answer to "do the codes match?". `true` yields the record; `false` discards
    /// the session.
    ///
    /// # Errors
    ///
    /// `WrongOrder` before the code was available, `Expired` or `Failed`.
    pub fn confirm(&mut self, matches: bool, now: u64) -> Result<Option<PairedRecord>, PairError> {
        self.alive(now)?;
        if self.step != Step::Matched {
            return self.fail(PairError::WrongOrder);
        }
        if !matches {
            self.step = Step::Failed;
            return Ok(None);
        }
        let (peer, params) = (
            self.peer.take().ok_or(PairError::Failed)?,
            self.params.ok_or(PairError::Failed)?,
        );
        let own = address_of(&self.own_pubkey).ok_or(PairError::Failed)?;
        let peer_address = address_of(&peer.pubkey).ok_or(PairError::Failed)?;
        let commit = self.commit.ok_or(PairError::Failed)?;
        let transcript = match self.role {
            PairRole::Main => main_statement(&commit, &self.own(), &self.owner_name, params, &peer),
            PairRole::Guardian => {
                main_statement(&commit, &peer, &self.owner_name, params, &self.own())
            }
        };
        self.step = Step::Done;
        Ok(Some(PairedRecord {
            role: self.role,
            own,
            peer: peer_address,
            peer_pubkey: peer.pubkey,
            peer_label: peer.label,
            owner_name: std::mem::take(&mut self.owner_name),
            params,
            created_at: now,
            transcript,
        }))
    }
}
