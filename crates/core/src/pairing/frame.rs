//! The frames two phones exchange as QR codes or pasted text.
//!
//! A frame is a version byte, a kind byte and fixed-width fields, big-endian. It travels as
//! one to four text parts, `vgp1:{i}/{n}:{base64url}`, so that a large one can be shown as a
//! sequence of codes. Decoding accepts the parts in any order and rejects everything else: a
//! different version, a repeated or missing part, padding, bytes after the last field, a
//! label that is not plain text and any number that is out of range. Nothing a frame says is
//! trusted by being decoded; the pairing and signing code check what it means.

use alloy_primitives::{Address, U256};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use k256::ecdsa::VerifyingKey;

use super::{
    MAX_LABEL_BYTES, MAX_OWNER_NAME_BYTES, PairParams, PairRole, label_is_plain,
    owner_name_is_plain,
};
use crate::vault::{Operation, SafeTx, VaultConfig, VaultParams};

/// Most bytes a frame may carry before encoding.
pub const MAX_PAYLOAD: usize = 2_048;
/// Most characters one text part may have, header included.
pub const MAX_PART_LEN: usize = 700;
pub const MAX_PARTS: usize = 4;
/// Most call data a `SafeTxRequest` may carry. The rest of that frame is under 260 bytes, so
/// this keeps a request inside `MAX_PAYLOAD` and four parts. A guardian replacement carries the
/// new canceller's deployment code and needs about 1,600 of it.
pub const MAX_CALL_DATA: usize = 1_784;

const VERSION: u8 = 1;
const PART_PREFIX: &str = "vgp1:";
/// `vgp1:` plus `i/n:`.
const HEADER_LEN: usize = PART_PREFIX.len() + 4;
const SALT_LEN: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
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
}

/// A vault the main phone hands to the guardian that took over: the contracts the guardian pins,
/// and the two accounts and the network they belong to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VaultMove {
    pub chain_id: u64,
    pub safe: Address,
    pub delay: Address,
    pub canceller: Address,
    pub owner: Address,
    pub guardian: Address,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Frame {
    /// Step 1, shown by the main phone.
    PairCommit {
        commit: [u8; 32],
    },
    /// Step 2, shown by the guardian: its key and nonce, signed over the commit it scanned.
    PairGuardian {
        pubkey: [u8; 33],
        nonce: [u8; 16],
        label: String,
        signature: [u8; 65],
    },
    /// Step 3, shown by the main phone: what the commit hid, plus the agreed parameters, signed.
    PairReveal {
        pubkey: [u8; 33],
        nonce: [u8; 16],
        label: String,
        /// What the owner asked the guardian to call it; may be empty.
        owner_name: String,
        params: PairParams,
        signature: [u8; 65],
    },
    /// The vault the main phone built, signed over the pairing it belongs to.
    VaultPlan {
        params: VaultParams,
        signature: [u8; 65],
    },
    /// The raw fields of a Safe transaction, never a hash, so the signing phone decodes and
    /// hashes them itself. `owner_signature` is the sender's own Safe signature over that hash;
    /// `signature` binds the request, its expiry and the pairing it belongs to to the sender's
    /// pairing key.
    SafeTxRequest {
        tx: SafeTx,
        origin: PairRole,
        expires_at: u64,
        owner_signature: [u8; 65],
        signature: [u8; 65],
    },
    Signature {
        safe_tx_hash: [u8; 32],
        signer: Address,
        signature: [u8; 65],
    },
    VaultDescriptor {
        config: VaultConfig,
    },
    /// A vault handed to the guardian that replaced the old one, signed over the pairing.
    VaultMove {
        moved: VaultMove,
        signature: [u8; 65],
    },
}

mod kind {
    pub const COMMIT: u8 = 1;
    pub const GUARDIAN: u8 = 2;
    /// The reveal of the first release was kind 3 and had no owner name. It is not read any
    /// more, so a phone that has not been updated cannot pair as if it had agreed to a name.
    pub const REVEAL: u8 = 9;
    pub const PLAN: u8 = 4;
    pub const REQUEST: u8 = 5;
    pub const SIGNATURE: u8 = 6;
    pub const DESCRIPTOR: u8 = 7;
    pub const MOVE: u8 = 8;
}

/// The text parts for `frame`.
///
/// # Errors
///
/// `TooLarge` when the frame does not fit, `Malformed` for a field that decoding would refuse.
pub fn frame_encode(frame: &Frame) -> Result<Vec<String>, FrameError> {
    let payload = to_bytes(frame)?;
    if payload.len() > MAX_PAYLOAD {
        return Err(FrameError::TooLarge);
    }
    let text = URL_SAFE_NO_PAD.encode(&payload);
    let count = text.len().div_ceil(MAX_PART_LEN - HEADER_LEN);
    if count == 0 || count > MAX_PARTS {
        return Err(FrameError::TooLarge);
    }
    // Equal parts scan more evenly than one full code followed by a nearly empty one.
    let size = text.len().div_ceil(count);
    let mut parts = Vec::with_capacity(count);
    for index in 0..count {
        let start = index * size;
        let end = (start + size).min(text.len());
        let chunk = text.get(start..end).ok_or(FrameError::Malformed)?;
        parts.push(format!("{PART_PREFIX}{}/{count}:{chunk}", index + 1));
    }
    Ok(parts)
}

/// How long a signing request stays valid after the phone that built it showed it.
pub const REQUEST_LIFETIME_SECS: u64 = 300;

impl Frame {
    /// A request to sign must still have time left, and may not claim more than its five
    /// minutes: a sender with a wrong clock cannot make a request that never goes stale. Other
    /// frames carry no expiry. `now` is the receiving phone's own clock.
    ///
    /// # Errors
    ///
    /// `Expired` for a request outside that window.
    pub fn check_fresh(&self, now: u64) -> Result<(), FrameError> {
        match self {
            Self::SafeTxRequest { expires_at, .. }
                if *expires_at <= now
                    || *expires_at > now.saturating_add(REQUEST_LIFETIME_SECS) =>
            {
                Err(FrameError::Expired)
            }
            _ => Ok(()),
        }
    }
}

/// [`frame_decode`], then the freshness check against the receiver's clock. Every path that
/// reads a request from the other phone uses this one.
///
/// # Errors
///
/// The first thing wrong with the parts or the frame, or `Expired`.
pub fn frame_decode_at<S: AsRef<str>>(parts: &[S], now: u64) -> Result<Frame, FrameError> {
    let frame = frame_decode(parts)?;
    frame.check_fresh(now)?;
    Ok(frame)
}

/// Reassembles the parts, in any order, and parses the frame they carry.
///
/// # Errors
///
/// The first thing wrong with the parts or the frame.
pub fn frame_decode<S: AsRef<str>>(parts: &[S]) -> Result<Frame, FrameError> {
    if parts.is_empty() || parts.len() > MAX_PARTS {
        return Err(FrameError::Incomplete);
    }
    let mut slots: [Option<&str>; MAX_PARTS] = [None; MAX_PARTS];
    let mut total = None;
    for part in parts {
        let (index, count, body) = split_part(part.as_ref())?;
        if *total.get_or_insert(count) != count {
            return Err(FrameError::Inconsistent);
        }
        let slot = slots.get_mut(index - 1).ok_or(FrameError::BadPart)?;
        if slot.replace(body).is_some() {
            return Err(FrameError::Inconsistent);
        }
    }
    let count = total.ok_or(FrameError::Incomplete)?;
    if parts.len() != count {
        return Err(FrameError::Incomplete);
    }
    let mut text = String::new();
    for slot in slots.iter().take(count) {
        text.push_str(slot.ok_or(FrameError::Incomplete)?);
    }
    // Four parts of base64 hold more than the payload limit; refuse before decoding them.
    if text.len() > MAX_PAYLOAD.div_ceil(3) * 4 {
        return Err(FrameError::TooLarge);
    }
    let payload = URL_SAFE_NO_PAD
        .decode(text.as_bytes())
        .map_err(|_| FrameError::BadPart)?;
    if payload.len() > MAX_PAYLOAD {
        return Err(FrameError::TooLarge);
    }
    from_bytes(&payload)
}

/// `(index, count, body)` of `vgp1:i/n:body`, with single-digit numbers.
fn split_part(part: &str) -> Result<(usize, usize, &str), FrameError> {
    if part.len() > MAX_PART_LEN || !part.is_ascii() {
        return Err(FrameError::BadPart);
    }
    let rest = part
        .strip_prefix(PART_PREFIX)
        .ok_or(FrameError::BadPart)?
        .as_bytes();
    let (&index, rest) = rest.split_first().ok_or(FrameError::BadPart)?;
    let (&slash, rest) = rest.split_first().ok_or(FrameError::BadPart)?;
    let (&count, rest) = rest.split_first().ok_or(FrameError::BadPart)?;
    let (&colon, body) = rest.split_first().ok_or(FrameError::BadPart)?;
    let digit = |byte: u8| match byte {
        b'1'..=b'4' => Some(usize::from(byte - b'0')),
        _ => None,
    };
    let (index, count) = (
        digit(index).ok_or(FrameError::BadPart)?,
        digit(count).ok_or(FrameError::BadPart)?,
    );
    if slash != b'/' || colon != b':' || index > count || body.is_empty() {
        return Err(FrameError::BadPart);
    }
    let body = std::str::from_utf8(body).map_err(|_| FrameError::BadPart)?;
    Ok((index, count, body))
}

fn to_bytes(frame: &Frame) -> Result<Vec<u8>, FrameError> {
    let mut out = Writer(vec![VERSION]);
    match frame {
        Frame::PairCommit { commit } => {
            out.u8(kind::COMMIT);
            out.bytes(commit);
        }
        Frame::PairGuardian {
            pubkey,
            nonce,
            label,
            signature,
        } => {
            out.u8(kind::GUARDIAN);
            out.public_key(pubkey)?;
            out.bytes(nonce);
            out.label(label)?;
            out.signature(signature)?;
        }
        Frame::PairReveal {
            pubkey,
            nonce,
            label,
            owner_name,
            params,
            signature,
        } => {
            out.u8(kind::REVEAL);
            out.public_key(pubkey)?;
            out.bytes(nonce);
            out.label(label)?;
            out.owner_name(owner_name)?;
            out.bytes(&params.to_bytes());
            out.signature(signature)?;
        }
        Frame::VaultPlan { params, signature } => {
            out.u8(kind::PLAN);
            out.u64(params.chain_id);
            out.bytes(params.owner.as_slice());
            out.bytes(params.guardian.as_slice());
            out.u32(params.cooldown_secs);
            if params.salt.len() != SALT_LEN {
                return Err(FrameError::Malformed);
            }
            out.bytes(&params.salt);
            out.signature(signature)?;
        }
        Frame::SafeTxRequest {
            tx,
            origin,
            expires_at,
            owner_signature,
            signature,
        } => {
            out.u8(kind::REQUEST);
            out.u64(tx.chain_id);
            out.bytes(tx.safe.as_slice());
            out.bytes(tx.to.as_slice());
            out.bytes(&tx.value.to_be_bytes::<32>());
            out.u8(tx.operation.code());
            out.bytes(&tx.nonce.to_be_bytes::<32>());
            if tx.data.len() > MAX_CALL_DATA {
                return Err(FrameError::TooLarge);
            }
            out.u16(u16::try_from(tx.data.len()).map_err(|_| FrameError::TooLarge)?);
            out.bytes(&tx.data);
            out.u8(origin.code());
            out.u64(*expires_at);
            out.signature(owner_signature)?;
            out.signature(signature)?;
        }
        Frame::Signature {
            safe_tx_hash,
            signer,
            signature,
        } => {
            out.u8(kind::SIGNATURE);
            out.bytes(safe_tx_hash);
            out.bytes(signer.as_slice());
            out.signature(signature)?;
        }
        Frame::VaultDescriptor { config } => {
            out.u8(kind::DESCRIPTOR);
            out.u64(config.chain_id);
            for address in [
                config.safe,
                config.delay,
                config.canceller,
                config.owner,
                config.guardian,
            ] {
                out.bytes(address.as_slice());
            }
            out.u32(config.cooldown_secs);
            out.u32(config.expiration_secs);
        }
        Frame::VaultMove { moved, signature } => {
            out.u8(kind::MOVE);
            out.u64(moved.chain_id);
            for address in [
                moved.safe,
                moved.delay,
                moved.canceller,
                moved.owner,
                moved.guardian,
            ] {
                out.bytes(address.as_slice());
            }
            out.signature(signature)?;
        }
    }
    Ok(out.0)
}

fn from_bytes(payload: &[u8]) -> Result<Frame, FrameError> {
    let mut input = Reader(payload);
    if input.u8()? != VERSION {
        return Err(FrameError::UnknownVersion);
    }
    let frame = match input.u8()? {
        kind::COMMIT => Frame::PairCommit {
            commit: input.array()?,
        },
        kind::GUARDIAN => Frame::PairGuardian {
            pubkey: input.public_key()?,
            nonce: input.array()?,
            label: input.label()?,
            signature: input.signature()?,
        },
        kind::REVEAL => Frame::PairReveal {
            pubkey: input.public_key()?,
            nonce: input.array()?,
            label: input.label()?,
            owner_name: input.owner_name()?,
            params: PairParams::from_bytes(&input.array()?),
            signature: input.signature()?,
        },
        kind::PLAN => Frame::VaultPlan {
            params: VaultParams {
                chain_id: input.u64()?,
                owner: input.address()?,
                guardian: input.address()?,
                cooldown_secs: input.u32()?,
                salt: input.array::<SALT_LEN>()?.to_vec(),
            },
            signature: input.signature()?,
        },
        kind::REQUEST => {
            let chain_id = input.u64()?;
            let safe = input.address()?;
            let to = input.address()?;
            let value = U256::from_be_bytes(input.array::<32>()?);
            let operation = match input.u8()? {
                0 => Operation::Call,
                1 => Operation::DelegateCall,
                _ => return Err(FrameError::Malformed),
            };
            let nonce = U256::from_be_bytes(input.array::<32>()?);
            let length = usize::from(input.u16()?);
            if length > MAX_CALL_DATA {
                return Err(FrameError::TooLarge);
            }
            let data = input.take(length)?.to_vec();
            let origin = PairRole::from_code(input.u8()?).ok_or(FrameError::Malformed)?;
            Frame::SafeTxRequest {
                tx: SafeTx {
                    chain_id,
                    safe,
                    to,
                    value,
                    data,
                    operation,
                    nonce,
                },
                origin,
                expires_at: input.u64()?,
                owner_signature: input.signature()?,
                signature: input.signature()?,
            }
        }
        kind::SIGNATURE => Frame::Signature {
            safe_tx_hash: input.array()?,
            signer: input.address()?,
            signature: input.signature()?,
        },
        kind::DESCRIPTOR => Frame::VaultDescriptor {
            config: VaultConfig {
                chain_id: input.u64()?,
                safe: input.address()?,
                delay: input.address()?,
                canceller: input.address()?,
                owner: input.address()?,
                guardian: input.address()?,
                cooldown_secs: input.u32()?,
                expiration_secs: input.u32()?,
            },
        },
        kind::MOVE => Frame::VaultMove {
            moved: VaultMove {
                chain_id: input.u64()?,
                safe: input.address()?,
                delay: input.address()?,
                canceller: input.address()?,
                owner: input.address()?,
                guardian: input.address()?,
            },
            signature: input.signature()?,
        },
        _ => return Err(FrameError::UnknownKind),
    };
    if !input.0.is_empty() {
        return Err(FrameError::TrailingData);
    }
    Ok(frame)
}

struct Writer(Vec<u8>);

impl Writer {
    fn u8(&mut self, value: u8) {
        self.0.push(value);
    }

    fn u16(&mut self, value: u16) {
        self.0.extend_from_slice(&value.to_be_bytes());
    }

    fn u32(&mut self, value: u32) {
        self.0.extend_from_slice(&value.to_be_bytes());
    }

    fn u64(&mut self, value: u64) {
        self.0.extend_from_slice(&value.to_be_bytes());
    }

    fn bytes(&mut self, value: &[u8]) {
        self.0.extend_from_slice(value);
    }

    fn public_key(&mut self, key: &[u8; 33]) -> Result<(), FrameError> {
        VerifyingKey::from_sec1_bytes(key).map_err(|_| FrameError::Malformed)?;
        self.bytes(key);
        Ok(())
    }

    fn signature(&mut self, signature: &[u8; 65]) -> Result<(), FrameError> {
        if !matches!(signature.last(), Some(27 | 28)) {
            return Err(FrameError::Malformed);
        }
        self.bytes(signature);
        Ok(())
    }

    fn label(&mut self, label: &str) -> Result<(), FrameError> {
        if !label_is_plain(label) {
            return Err(FrameError::Malformed);
        }
        self.u8(u8::try_from(label.len()).map_err(|_| FrameError::Malformed)?);
        self.bytes(label.as_bytes());
        Ok(())
    }

    fn owner_name(&mut self, name: &str) -> Result<(), FrameError> {
        if !owner_name_is_plain(name) {
            return Err(FrameError::Malformed);
        }
        self.u8(u8::try_from(name.len()).map_err(|_| FrameError::Malformed)?);
        self.bytes(name.as_bytes());
        Ok(())
    }
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, length: usize) -> Result<&'a [u8], FrameError> {
        let (head, tail) = self
            .0
            .split_at_checked(length)
            .ok_or(FrameError::Malformed)?;
        self.0 = tail;
        Ok(head)
    }

    fn array<const N: usize>(&mut self) -> Result<[u8; N], FrameError> {
        self.take(N)?.try_into().map_err(|_| FrameError::Malformed)
    }

    fn u8(&mut self) -> Result<u8, FrameError> {
        Ok(u8::from_be_bytes(self.array()?))
    }

    fn u16(&mut self) -> Result<u16, FrameError> {
        Ok(u16::from_be_bytes(self.array()?))
    }

    fn u32(&mut self) -> Result<u32, FrameError> {
        Ok(u32::from_be_bytes(self.array()?))
    }

    fn u64(&mut self) -> Result<u64, FrameError> {
        Ok(u64::from_be_bytes(self.array()?))
    }

    fn address(&mut self) -> Result<Address, FrameError> {
        Ok(Address::from(self.array::<20>()?))
    }

    /// A compressed secp256k1 point that is on the curve.
    fn public_key(&mut self) -> Result<[u8; 33], FrameError> {
        let key: [u8; 33] = self.array()?;
        VerifyingKey::from_sec1_bytes(&key).map_err(|_| FrameError::Malformed)?;
        Ok(key)
    }

    /// `r || s || v` with `v` of 27 or 28.
    fn signature(&mut self) -> Result<[u8; 65], FrameError> {
        let signature: [u8; 65] = self.array()?;
        if !matches!(signature.last(), Some(27 | 28)) {
            return Err(FrameError::Malformed);
        }
        Ok(signature)
    }

    fn label(&mut self) -> Result<String, FrameError> {
        let length = usize::from(self.u8()?);
        if length > MAX_LABEL_BYTES {
            return Err(FrameError::Malformed);
        }
        let label = std::str::from_utf8(self.take(length)?).map_err(|_| FrameError::Malformed)?;
        if !label_is_plain(label) {
            return Err(FrameError::Malformed);
        }
        Ok(label.to_owned())
    }

    fn owner_name(&mut self) -> Result<String, FrameError> {
        let length = usize::from(self.u8()?);
        if length > MAX_OWNER_NAME_BYTES {
            return Err(FrameError::Malformed);
        }
        let name = std::str::from_utf8(self.take(length)?).map_err(|_| FrameError::Malformed)?;
        if !owner_name_is_plain(name) {
            return Err(FrameError::Malformed);
        }
        Ok(name.to_owned())
    }
}
