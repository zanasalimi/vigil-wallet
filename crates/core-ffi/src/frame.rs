//! The frames two phones exchange, on the FFI boundary. Encoding and decoding are pure, so they
//! are part of the TypeScript surface; the pairing session that produces and consumes the
//! pairing frames is native-only. All parsing rules live in `vigil_core::pairing`.

use vigil_core::pairing as core;

use crate::guard::guarded;
use crate::policy::parse_address;
use crate::vault::{SafeTx, VaultConfig, VaultParams};

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PairRole {
    Main,
    Guardian,
}

impl From<PairRole> for core::PairRole {
    fn from(role: PairRole) -> Self {
        match role {
            PairRole::Main => Self::Main,
            PairRole::Guardian => Self::Guardian,
        }
    }
}

impl From<core::PairRole> for PairRole {
    fn from(role: core::PairRole) -> Self {
        match role {
            core::PairRole::Main => Self::Main,
            core::PairRole::Guardian => Self::Guardian,
        }
    }
}

/// What the two phones agree to build.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct PairParams {
    pub chain_id: u64,
    /// 86400 or 172800.
    pub cooldown_secs: u32,
    /// 604800.
    pub expiration_secs: u32,
}

impl From<PairParams> for core::PairParams {
    fn from(params: PairParams) -> Self {
        Self {
            chain_id: params.chain_id,
            cooldown_secs: params.cooldown_secs,
            expiration_secs: params.expiration_secs,
        }
    }
}

impl From<core::PairParams> for PairParams {
    fn from(params: core::PairParams) -> Self {
        Self {
            chain_id: params.chain_id,
            cooldown_secs: params.cooldown_secs,
            expiration_secs: params.expiration_secs,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum FrameError {
    #[error("a part is not in the expected text form")]
    BadPart,
    #[error("the frame is too large")]
    TooLarge,
    #[error("a part is missing")]
    Incomplete,
    #[error("a part is repeated or does not belong to the others")]
    Inconsistent,
    #[error("the frame comes from a version this build does not know")]
    UnknownVersion,
    #[error("the frame is of a kind this build does not know")]
    UnknownKind,
    #[error("the frame is damaged")]
    Malformed,
    #[error("the frame has bytes after its last field")]
    TrailingData,
    #[error("the request has expired, or claims to outlive its five minutes")]
    Expired,
    #[error("internal error")]
    Internal,
}

impl From<core::FrameError> for FrameError {
    fn from(error: core::FrameError) -> Self {
        match error {
            core::FrameError::BadPart => Self::BadPart,
            core::FrameError::TooLarge => Self::TooLarge,
            core::FrameError::Incomplete => Self::Incomplete,
            core::FrameError::Inconsistent => Self::Inconsistent,
            core::FrameError::UnknownVersion => Self::UnknownVersion,
            core::FrameError::UnknownKind => Self::UnknownKind,
            core::FrameError::Malformed => Self::Malformed,
            core::FrameError::TrailingData => Self::TrailingData,
            core::FrameError::Expired => Self::Expired,
        }
    }
}

/// A vault the main phone hands to the guardian that took over, as EIP-55 addresses.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultMove {
    pub chain_id: u64,
    pub safe: String,
    pub delay: String,
    pub canceller: String,
    pub owner: String,
    pub guardian: String,
}

impl TryFrom<&VaultMove> for core::VaultMove {
    type Error = FrameError;

    fn try_from(moved: &VaultMove) -> Result<Self, FrameError> {
        let address = |text: &str| parse_address(text).map_err(|_| FrameError::Malformed);
        Ok(Self {
            chain_id: moved.chain_id,
            safe: address(&moved.safe)?,
            delay: address(&moved.delay)?,
            canceller: address(&moved.canceller)?,
            owner: address(&moved.owner)?,
            guardian: address(&moved.guardian)?,
        })
    }
}

impl From<core::VaultMove> for VaultMove {
    fn from(moved: core::VaultMove) -> Self {
        Self {
            chain_id: moved.chain_id,
            safe: moved.safe.to_string(),
            delay: moved.delay.to_string(),
            canceller: moved.canceller.to_string(),
            owner: moved.owner.to_string(),
            guardian: moved.guardian.to_string(),
        }
    }
}

/// A message between the two phones. Byte fields have fixed lengths; one of another length is
/// `Malformed`.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum Frame {
    /// 32 bytes.
    PairCommit {
        commit: Vec<u8>,
    },
    /// A 33-byte compressed key, a 16-byte nonce, a label of at most 24 bytes and the 65-byte
    /// signature that proves the guardian holds the key.
    PairGuardian {
        pubkey: Vec<u8>,
        nonce: Vec<u8>,
        label: String,
        signature: Vec<u8>,
    },
    PairReveal {
        pubkey: Vec<u8>,
        nonce: Vec<u8>,
        label: String,
        /// What the owner asked the guardian to call it; may be empty. Untrusted text.
        owner_name: String,
        params: PairParams,
        signature: Vec<u8>,
    },
    /// The vault the main phone built and the 65-byte signature it made over this pairing and
    /// those parameters.
    VaultPlan {
        params: VaultParams,
        signature: Vec<u8>,
    },
    /// The raw fields of a Safe transaction, never a hash.
    SafeTxRequest {
        tx: SafeTx,
        origin: PairRole,
        /// Unix seconds.
        expires_at: u64,
        /// 65 bytes: the sender's Safe signature over the transaction.
        owner_signature: Vec<u8>,
        /// 65 bytes: the sender's pairing signature over the request.
        signature: Vec<u8>,
    },
    Signature {
        /// 32 bytes.
        safe_tx_hash: Vec<u8>,
        /// EIP-55 address.
        signer: String,
        /// 65 bytes, `r || s || v`.
        signature: Vec<u8>,
    },
    VaultDescriptor {
        config: VaultConfig,
    },
    /// A vault the main phone signed over this pairing, for the guardian that replaced the old one.
    VaultMove {
        moved: VaultMove,
        /// 65 bytes.
        signature: Vec<u8>,
    },
}

fn fixed<const N: usize>(bytes: &[u8]) -> Result<[u8; N], FrameError> {
    bytes.try_into().map_err(|_| FrameError::Malformed)
}

impl TryFrom<&Frame> for core::Frame {
    type Error = FrameError;

    fn try_from(frame: &Frame) -> Result<Self, FrameError> {
        let malformed = |_| FrameError::Malformed;
        Ok(match frame {
            Frame::PairCommit { commit } => Self::PairCommit {
                commit: fixed(commit)?,
            },
            Frame::PairGuardian {
                pubkey,
                nonce,
                label,
                signature,
            } => Self::PairGuardian {
                pubkey: fixed(pubkey)?,
                nonce: fixed(nonce)?,
                label: label.clone(),
                signature: fixed(signature)?,
            },
            Frame::PairReveal {
                pubkey,
                nonce,
                label,
                owner_name,
                params,
                signature,
            } => Self::PairReveal {
                pubkey: fixed(pubkey)?,
                nonce: fixed(nonce)?,
                label: label.clone(),
                owner_name: owner_name.clone(),
                params: (*params).into(),
                signature: fixed(signature)?,
            },
            Frame::VaultPlan { params, signature } => Self::VaultPlan {
                params: params.try_into().map_err(malformed)?,
                signature: fixed(signature)?,
            },
            Frame::SafeTxRequest {
                tx,
                origin,
                expires_at,
                owner_signature,
                signature,
            } => Self::SafeTxRequest {
                tx: tx.try_into().map_err(malformed)?,
                origin: (*origin).into(),
                expires_at: *expires_at,
                owner_signature: fixed(owner_signature)?,
                signature: fixed(signature)?,
            },
            Frame::Signature {
                safe_tx_hash,
                signer,
                signature,
            } => Self::Signature {
                safe_tx_hash: fixed(safe_tx_hash)?,
                signer: parse_address(signer).map_err(malformed)?,
                signature: fixed(signature)?,
            },
            Frame::VaultDescriptor { config } => Self::VaultDescriptor {
                config: config.parse().map_err(|_| FrameError::Malformed)?,
            },
            Frame::VaultMove { moved, signature } => Self::VaultMove {
                moved: moved.try_into()?,
                signature: fixed(signature)?,
            },
        })
    }
}

impl From<core::Frame> for Frame {
    fn from(frame: core::Frame) -> Self {
        match frame {
            core::Frame::PairCommit { commit } => Self::PairCommit {
                commit: commit.to_vec(),
            },
            core::Frame::PairGuardian {
                pubkey,
                nonce,
                label,
                signature,
            } => Self::PairGuardian {
                pubkey: pubkey.to_vec(),
                nonce: nonce.to_vec(),
                label,
                signature: signature.to_vec(),
            },
            core::Frame::PairReveal {
                pubkey,
                nonce,
                label,
                owner_name,
                params,
                signature,
            } => Self::PairReveal {
                pubkey: pubkey.to_vec(),
                nonce: nonce.to_vec(),
                label,
                owner_name,
                params: params.into(),
                signature: signature.to_vec(),
            },
            core::Frame::VaultPlan { params, signature } => Self::VaultPlan {
                params: (&params).into(),
                signature: signature.to_vec(),
            },
            core::Frame::SafeTxRequest {
                tx,
                origin,
                expires_at,
                owner_signature,
                signature,
            } => Self::SafeTxRequest {
                tx: (&tx).into(),
                origin: origin.into(),
                expires_at,
                owner_signature: owner_signature.to_vec(),
                signature: signature.to_vec(),
            },
            core::Frame::Signature {
                safe_tx_hash,
                signer,
                signature,
            } => Self::Signature {
                safe_tx_hash: safe_tx_hash.to_vec(),
                signer: signer.to_string(),
                signature: signature.to_vec(),
            },
            core::Frame::VaultDescriptor { config } => Self::VaultDescriptor {
                config: (&config).into(),
            },
            core::Frame::VaultMove { moved, signature } => Self::VaultMove {
                moved: moved.into(),
                signature: signature.to_vec(),
            },
        }
    }
}

/// One to four text parts, each at most 700 characters, `vgp1:{i}/{n}:{base64url}`. Show them
/// as a sequence of QR codes or share them as text.
#[uniffi::export]
pub fn frame_encode(frame: Frame) -> Result<Vec<String>, FrameError> {
    guarded(|| {
        let frame = core::Frame::try_from(&frame)?;
        Ok(core::frame_encode(&frame)?)
    })
}

/// Parts in any order, and `now` (Unix seconds) from the phone's own clock: a signing request
/// that has expired, or that claims more than five minutes of life, is `Expired`. Strict: an unknown version, a missing or repeated part, padding, bytes
/// after the last field and any field out of range are errors. A decoded frame is only a
/// claim; nothing in it is trusted until the step that uses it has checked it.
#[uniffi::export]
pub fn frame_decode(parts: Vec<String>, now: u64) -> Result<Frame, FrameError> {
    guarded(|| Ok(core::frame_decode_at(&parts, now)?.into()))
}
