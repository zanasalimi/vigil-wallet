//! Pairing two phones, on the native surface only. The session's key signs the statements the
//! core builds and nothing else: JavaScript never sees the key, a digest to sign, or the
//! nonces, only the frames to show and the six digits to compare. The clock is read here so
//! the core stays free of it.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use vigil_core::pairing as core;
use vigil_core::signing::PairSignerKey;

use super::book::{BookError, ReleaseTicket, VaultKey, guarding_book};
use super::session::Session;
use crate::frame::{Frame, PairParams, PairRole};
use crate::guard::{Internal, guarded};

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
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
    #[error("the session is locked")]
    Locked,
    #[error("the pairing book refused this pairing")]
    Book { error: BookError },
    #[error("internal error")]
    Internal,
}

impl Internal for PairError {
    fn internal() -> Self {
        Self::Internal
    }
}

impl From<core::PairError> for PairError {
    fn from(error: core::PairError) -> Self {
        match error {
            core::PairError::NotAvailable => Self::NotAvailable,
            core::PairError::WrongOrder => Self::WrongOrder,
            core::PairError::Expired => Self::Expired,
            core::PairError::Failed => Self::Failed,
            core::PairError::BadLabel => Self::BadLabel,
            core::PairError::BadName => Self::BadName,
            core::PairError::BadParams => Self::BadParams,
            core::PairError::SameKey => Self::SameKey,
            core::PairError::BadFrame => Self::BadFrame,
            core::PairError::CommitMismatch => Self::CommitMismatch,
            core::PairError::BadSignature => Self::BadSignature,
            core::PairError::Randomness => Self::Randomness,
        }
    }
}

/// What a pairing leaves behind once both users have confirmed the code.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PairedRecord {
    pub role: PairRole,
    /// EIP-55 address of this phone's account.
    pub own: String,
    /// EIP-55 address of the other phone's account, proven by its signature.
    pub peer: String,
    /// 33-byte compressed key.
    pub peer_pubkey: Vec<u8>,
    pub peer_label: String,
    /// What the owner asked its guardian to call it; may be empty. Untrusted text.
    pub owner_name: String,
    pub params: PairParams,
    /// Unix seconds.
    pub created_at: u64,
    /// 32 bytes both phones hold alike; a vault plan is signed over it.
    pub transcript: Vec<u8>,
}

impl From<core::PairedRecord> for PairedRecord {
    fn from(record: core::PairedRecord) -> Self {
        Self {
            role: record.role.into(),
            own: record.own.to_string(),
            peer: record.peer.to_string(),
            peer_pubkey: record.peer_pubkey.to_vec(),
            peer_label: record.peer_label,
            owner_name: record.owner_name,
            params: record.params.into(),
            created_at: record.created_at,
            transcript: record.transcript.to_vec(),
        }
    }
}

impl TryFrom<PairedRecord> for core::PairedRecord {
    type Error = PairError;

    /// A record as native code stored it. A field of the wrong shape fails closed.
    fn try_from(record: PairedRecord) -> Result<Self, PairError> {
        Ok(Self {
            role: record.role.into(),
            own: record.own.parse().map_err(|_| PairError::BadFrame)?,
            peer: record.peer.parse().map_err(|_| PairError::BadFrame)?,
            peer_pubkey: record
                .peer_pubkey
                .try_into()
                .map_err(|_| PairError::BadFrame)?,
            peer_label: record.peer_label,
            owner_name: record.owner_name,
            params: record.params.into(),
            created_at: record.created_at,
            transcript: record
                .transcript
                .try_into()
                .map_err(|_| PairError::BadFrame)?,
        })
    }
}

/// The vault plan frame for the main phone's stored pairing, signed by `account`, which must be
/// the account that made the pairing. Only the salt is chosen by the caller; owner, guardian,
/// network and delay come from the record.
#[uniffi::export]
pub fn pair_sign_plan(
    session: Arc<Session>,
    account: u32,
    record: PairedRecord,
    salt: Vec<u8>,
) -> Result<Frame, PairError> {
    guarded(|| {
        let record = core::PairedRecord::try_from(record)?;
        session
            .with_pair_signer(PairSignerKey::Account { index: account }, |signer| {
                core::plan_frame(signer, &record, &salt).map_err(PairError::from)
            })
            .map(Into::into)
    })
}

/// The vault parameters of a plan frame, if the main phone this guardian paired with signed
/// them over this pairing.
#[uniffi::export]
pub fn pair_verify_plan(
    record: PairedRecord,
    frame: Frame,
) -> Result<crate::vault::VaultParams, PairError> {
    guarded(|| {
        let record = core::PairedRecord::try_from(record)?;
        let frame = core::Frame::try_from(&frame).map_err(|_| PairError::BadFrame)?;
        core::verify_plan(&record, &frame)
            .map(|params| (&params).into())
            .map_err(PairError::from)
    })
}

/// The frame that hands the vault to the guardian that replaced the old one, signed by `account`,
/// which must be the account that made the pairing. The owner, guardian and network come from the
/// record; only the three contracts are named.
#[uniffi::export]
pub fn pair_sign_move(
    session: Arc<Session>,
    account: u32,
    record: PairedRecord,
    safe: String,
    delay: String,
    canceller: String,
) -> Result<Frame, PairError> {
    guarded(|| {
        let record = core::PairedRecord::try_from(record)?;
        let address =
            |text: &str| crate::policy::parse_address(text).map_err(|_| PairError::BadFrame);
        let (safe, delay, canceller) = (address(&safe)?, address(&delay)?, address(&canceller)?);
        session
            .with_pair_signer(PairSignerKey::Account { index: account }, |signer| {
                core::move_frame(signer, &record, safe, delay, canceller).map_err(PairError::from)
            })
            .map(Into::into)
    })
}

/// The vault in a move frame, if the main phone this guardian paired with signed it over this
/// pairing and it names this guardian.
#[uniffi::export]
pub fn pair_verify_move(
    record: PairedRecord,
    frame: Frame,
) -> Result<crate::frame::VaultMove, PairError> {
    guarded(|| {
        let record = core::PairedRecord::try_from(record)?;
        let frame = core::Frame::try_from(&frame).map_err(|_| PairError::BadFrame)?;
        core::verify_move(&record, &frame)
            .map(Into::into)
            .map_err(PairError::from)
    })
}

/// Guardian: the vault code of `vault`, a vault this persona guards. It names the vault's
/// contracts and two accounts, signed by the guardian key of its pairing, for this phone to
/// show and to scan again after a restore. It never passes as a move.
///
/// # Errors
///
/// `NotAvailable` for a book that cannot be read or a vault this persona does not guard,
/// `BadParams` for a vault key that does not parse.
#[uniffi::export]
pub fn pair_vault_code(
    session: Arc<Session>,
    book: Vec<u8>,
    vault: VaultKey,
) -> Result<Frame, PairError> {
    guarded(|| {
        let vault = core::VaultKey::try_from(&vault).map_err(|_| PairError::BadParams)?;
        let (pin, pairing) = guarding_book(&book)?
            .guarded(vault)
            .map_err(|_| PairError::NotAvailable)?;
        let core::PairKey::Guardian { key, .. } = pairing.key else {
            return Err(PairError::NotAvailable);
        };
        let named = core::VaultMove {
            chain_id: pin.chain_id,
            safe: pin.safe,
            delay: pin.delay,
            canceller: pin.canceller,
            owner: pin.owner,
            guardian: pin.guardian,
        };
        session
            .with_pair_signer(PairSignerKey::Guardian(key), |signer| {
                core::vault_code_frame(signer, &pairing.record(), named).map_err(PairError::from)
            })
            .map(Into::into)
    })
}

/// How long a request built here stays valid. Shorter than the five minutes the receiver
/// accepts, so a little clock difference between the phones cannot make it unusable.
const RELEASE_WINDOW_SECS: u64 = 240;

/// What a request that passed every check says, for the guardian to show and sign, with the
/// ticket that alone lets the guardian answer it.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ReleaseRequest {
    pub tx: crate::vault::SafeTx,
    /// 32 bytes, computed here from `tx`.
    pub safe_tx_hash: Vec<u8>,
    /// 65 bytes, already checked against the main phone's account.
    pub owner_signature: Vec<u8>,
    pub ticket: Arc<ReleaseTicket>,
}

fn signature_bytes(bytes: &[u8]) -> Result<[u8; 65], PairError> {
    bytes.try_into().map_err(|_| PairError::BadFrame)
}

fn safe_tx(tx: &crate::vault::SafeTx) -> Result<vigil_core::vault::SafeTx, PairError> {
    vigil_core::vault::SafeTx::try_from(tx).map_err(|_| PairError::BadFrame)
}

/// The request frame for a Safe transaction that needs the guardian too, from the main phone.
/// `owner_signature` is this phone's own signature over the transaction. The expiry is set
/// here from the phone's clock, so the caller cannot ask for a request that outlives its window.
#[uniffi::export]
pub fn pair_sign_release_request(
    session: Arc<Session>,
    account: u32,
    record: PairedRecord,
    tx: crate::vault::SafeTx,
    owner_signature: Vec<u8>,
) -> Result<Frame, PairError> {
    guarded(|| {
        let record = core::PairedRecord::try_from(record)?;
        let tx = safe_tx(&tx)?;
        let owner_signature = signature_bytes(&owner_signature)?;
        let expires_at = now()?.saturating_add(RELEASE_WINDOW_SECS);
        session
            .with_pair_signer(PairSignerKey::Account { index: account }, |signer| {
                core::release_request(signer, &record, &tx, &owner_signature, expires_at)
                    .map_err(PairError::from)
            })
            .map(Into::into)
    })
}

/// The request in `frame`, if it is fresh, names a vault this persona guards and was made by
/// the owner of the pairing that holds that vault, and no other.
#[uniffi::export]
pub fn pair_verify_release_request(
    book: Vec<u8>,
    frame: Frame,
) -> Result<ReleaseRequest, PairError> {
    guarded(|| {
        let book = guarding_book(&book)?;
        let frame = core::Frame::try_from(&frame).map_err(|_| PairError::BadFrame)?;
        let ticket = book.verify_release_request(&frame, now()?)?;
        let request = ticket.request();
        Ok(ReleaseRequest {
            tx: (&request.tx).into(),
            safe_tx_hash: request.safe_tx_hash.to_vec(),
            owner_signature: request.owner_signature.to_vec(),
            ticket: ReleaseTicket::new(ticket),
        })
    })
}

/// The answer frame carrying the guardian's signature over the ticket's transaction, while the
/// ticket's pairing still guards its vault and the ticket has not expired.
#[uniffi::export]
pub fn pair_release_reply(
    book: Vec<u8>,
    ticket: Arc<ReleaseTicket>,
    signature: Vec<u8>,
) -> Result<Frame, PairError> {
    guarded(|| {
        guarding_book(&book)?
            .release_reply(ticket.inner(), &signature_bytes(&signature)?, now()?)
            .map(Into::into)
            .map_err(PairError::from)
    })
}

/// The guardian's signature in `frame` for `tx`, if it is for exactly that transaction and
/// recovers to the guardian this pairing recorded.
#[uniffi::export]
pub fn pair_verify_release_reply(
    record: PairedRecord,
    tx: crate::vault::SafeTx,
    frame: Frame,
) -> Result<crate::vault::SafeSignature, PairError> {
    guarded(|| {
        let record = core::PairedRecord::try_from(record)?;
        let frame = core::Frame::try_from(&frame).map_err(|_| PairError::BadFrame)?;
        core::verify_release_reply(&record, &safe_tx(&tx)?, &frame)
            .map(|signature| crate::vault::SafeSignature {
                signer: signature.signer.to_string(),
                signature: signature.signature.to_vec(),
            })
            .map_err(PairError::from)
    })
}

fn now() -> Result<u64, PairError> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .map_err(|_| PairError::Internal)
}

/// A confirmed pairing: its record and the persona's book with it added.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Confirmed {
    pub record: PairedRecord,
    pub book: Vec<u8>,
}

/// One pairing in progress. Every call is a step of the exchange in `vigil_core::pairing`; an
/// error ends it.
#[derive(uniffi::Object)]
pub struct Pairing {
    inner: Mutex<core::Pairing>,
    /// The key that signs this pairing's statements.
    key: PairSignerKey,
}

impl Pairing {
    fn run<T>(
        &self,
        call: impl FnOnce(&mut core::Pairing, u64) -> Result<T, core::PairError>,
    ) -> Result<T, PairError> {
        catch_unwind(AssertUnwindSafe(|| {
            let now = now()?;
            let mut guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            call(&mut guard, now).map_err(PairError::from)
        }))
        .unwrap_or(Err(PairError::Internal))
    }
}

#[uniffi::export]
impl Pairing {
    /// The main phone's side. `wallet` is the id, in the stored list `wallets`, of the
    /// derived wallet that will own the vault; any other entry is `NotAvailable`, because only
    /// a derived account can be found again from the recovery phrase. `owner_name` is what the
    /// guardian will call this owner, and `params` what both phones will build the vault with.
    #[uniffi::constructor]
    pub fn begin_main(
        session: Arc<Session>,
        wallets: Vec<u8>,
        wallet: u32,
        label: String,
        owner_name: String,
        params: PairParams,
    ) -> Result<Arc<Self>, PairError> {
        guarded(|| {
            let now = now()?;
            let index =
                super::wallets::derived_index(&wallets, wallet).ok_or(PairError::NotAvailable)?;
            let key = PairSignerKey::Account { index };
            let pairing = session.with_pair_signer(key, |signer| {
                core::Pairing::begin_main(signer, &label, &owner_name, params.into(), now)
                    .map_err(PairError::from)
            })?;
            Ok(Arc::new(Self {
                inner: Mutex::new(pairing),
                key,
            }))
        })
    }

    /// The guardian's side, with the lowest guardian key of this persona that `book` does not
    /// use and the chain shows unused, never a wallet account. `used_on_chain` holds, for each
    /// of the 64 guardian keys, whether its address has a nonce or a balance. The vault
    /// settings arrive from the main phone.
    #[uniffi::constructor]
    pub fn begin_guardian(
        session: Arc<Session>,
        label: String,
        book: Vec<u8>,
        used_on_chain: Vec<bool>,
    ) -> Result<Arc<Self>, PairError> {
        guarded(|| {
            let now = now()?;
            let used: &[bool; core::GUARDIAN_KEYS as usize] = used_on_chain
                .as_slice()
                .try_into()
                .map_err(|_| PairError::BadParams)?;
            let index = guarding_book(&book)?
                .next_guardian_index(used)
                .map_err(|error| PairError::Book {
                    error: error.into(),
                })?;
            let key = PairSignerKey::Guardian(core::GuardianKey::Tree { index });
            let pairing = session.with_pair_signer(key, |signer| {
                core::Pairing::begin_guardian(signer, &label, now).map_err(PairError::from)
            })?;
            Ok(Arc::new(Self {
                inner: Mutex::new(pairing),
                key,
            }))
        })
    }

    pub fn role(&self) -> PairRole {
        self.inner
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .role()
            .into()
    }

    /// The frame to show next; the same one again while that step lasts. The session that
    /// began the pairing signs it.
    pub fn frame(&self, session: Arc<Session>) -> Result<Frame, PairError> {
        session
            .with_pair_signer(self.key, |signer| {
                self.run(|pairing, now| pairing.frame(signer, now))
            })
            .map(Into::into)
    }

    /// Takes the other phone's frame. Only the one expected next is accepted, once.
    pub fn accept(&self, frame: Frame) -> Result<(), PairError> {
        let frame = core::Frame::try_from(&frame).map_err(|_| PairError::BadFrame)?;
        self.run(|pairing, now| pairing.accept(frame, now))
    }

    /// Six digits, once the other phone's frames have checked out. Both phones show the same.
    pub fn code(&self) -> Result<String, PairError> {
        self.run(|pairing, now| pairing.code(now))
    }

    /// The user's answer to "do the codes match?". `true` yields the record and `book` with
    /// the pairing added, to store together; `false` discards the session and yields nothing.
    /// A peer that is a key of either persona of this phone's words is refused, so one person
    /// never holds both signatures of a vault.
    pub fn confirm(
        &self,
        matches: bool,
        session: Arc<Session>,
        book: Vec<u8>,
    ) -> Result<Option<Confirmed>, PairError> {
        guarded(|| {
            let book = guarding_book(&book)?;
            let own = session.own_keys()?;
            let Some(record) = self.run(|pairing, now| pairing.confirm(matches, now))? else {
                return Ok(None);
            };
            let refused = |error: core::BookError| PairError::Book {
                error: error.into(),
            };
            core::check_not_self(&own, record.peer).map_err(refused)?;
            let key = match self.key {
                PairSignerKey::Account { index } => core::PairKey::Account { index },
                PairSignerKey::Guardian(key) => core::PairKey::Guardian {
                    key,
                    address: record.own,
                },
            };
            let next = book.paired(record.clone(), key).map_err(refused)?;
            Ok(Some(Confirmed {
                record: record.into(),
                book: next.encode(),
            }))
        })
    }
}
