//! Pairing two phones, on the native surface only. The session's key signs the statements the
//! core builds and nothing else: JavaScript never sees the key, a digest to sign, or the
//! nonces, only the frames to show and the six digits to compare. The clock is read here so
//! the core stays free of it.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use vigil_core::pairing as core;

use super::guard::Internal;
use super::session::Session;
use crate::frame::{Frame, PairParams, PairRole};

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
    super::guard::guarded(|| {
        let record = core::PairedRecord::try_from(record)?;
        session
            .with_pair_signer(core::PairRole::Main, account, |signer| {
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
    super::guard::guarded(|| {
        let record = core::PairedRecord::try_from(record)?;
        let frame = core::Frame::try_from(&frame).map_err(|_| PairError::BadFrame)?;
        core::verify_plan(&record, &frame)
            .map(|params| (&params).into())
            .map_err(PairError::from)
    })
}

fn now() -> Result<u64, PairError> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .map_err(|_| PairError::Internal)
}

/// One pairing in progress. Every call is a step of the exchange in `vigil_core::pairing`; an
/// error ends it.
#[derive(uniffi::Object)]
pub struct Pairing {
    inner: Mutex<core::Pairing>,
    /// The derived account that signs for a main phone; always 0 for a guardian.
    account: u32,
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
    /// The main phone's side. `account` is the derived account that will own the vault;
    /// `params` are what both phones will build it with.
    #[uniffi::constructor]
    pub fn begin_main(
        session: Arc<Session>,
        account: u32,
        label: String,
        params: PairParams,
    ) -> Result<Arc<Self>, PairError> {
        super::guard::guarded(|| {
            let now = now()?;
            let pairing = session.with_pair_signer(core::PairRole::Main, account, |signer| {
                core::Pairing::begin_main(signer, &label, params.into(), now)
                    .map_err(PairError::from)
            })?;
            Ok(Arc::new(Self {
                inner: Mutex::new(pairing),
                account,
            }))
        })
    }

    /// The guardian's side, with the install's only key. The vault settings arrive from the
    /// main phone.
    #[uniffi::constructor]
    pub fn begin_guardian(session: Arc<Session>, label: String) -> Result<Arc<Self>, PairError> {
        super::guard::guarded(|| {
            let now = now()?;
            let pairing = session.with_pair_signer(core::PairRole::Guardian, 0, |signer| {
                core::Pairing::begin_guardian(signer, &label, now).map_err(PairError::from)
            })?;
            Ok(Arc::new(Self {
                inner: Mutex::new(pairing),
                account: 0,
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
        let role = self.role();
        session
            .with_pair_signer(role.into(), self.account, |signer| {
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

    /// The user's answer to "do the codes match?". `true` yields the record; `false` discards
    /// the session and yields nothing.
    pub fn confirm(&self, matches: bool) -> Result<Option<PairedRecord>, PairError> {
        self.run(|pairing, now| pairing.confirm(matches, now))
            .map(|record| record.map(Into::into))
    }
}
