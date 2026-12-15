//! Handing a Safe transaction that needs both owners from one phone to the other and getting
//! the second signature back.
//!
//! The frames travel as QR codes or pasted text, so anyone on the way can read, replace or
//! replay them. Nothing in them is trusted until it has been checked here:
//!
//! - A request carries the raw fields of the transaction. The guardian hashes them itself, so
//!   a field changed on the way changes the hash, and the main phone's own signature over the
//!   original hash then recovers to some other address and the request is refused.
//! - A second signature, made with the main phone's pairing key, covers the hash, the expiry
//!   and the pairing transcript. It stops a relay from extending a request's life or using one
//!   from an earlier pairing of the same two phones.
//! - The answer is accepted only for the hash the main phone computed for the transaction it
//!   sent, and only if it recovers to the guardian recorded in the pairing.

use alloy_primitives::{Address, B256, keccak256};

use super::{Frame, PairError, PairRole, PairSigner, PairedRecord, address_of, signed_by};
use crate::policy::{VaultRef, VaultRole};
use crate::vault::{SafeSignature, SafeTx, recover, safe_tx_hash};

const RELEASE_DOMAIN: &[u8] = b"VIGIL-PAIR-RELEASE-V1";

/// What a request that passed every check says. The guardian shows and signs `tx`; the other
/// fields are what it verified.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReleaseRequest {
    pub tx: SafeTx,
    pub safe_tx_hash: [u8; 32],
    pub owner_signature: [u8; 65],
}

fn release_statement(
    transcript: &[u8; 32],
    hash: &B256,
    expires_at: u64,
    owner_signature: &[u8; 65],
) -> [u8; 32] {
    let mut data = RELEASE_DOMAIN.to_vec();
    data.extend_from_slice(transcript);
    data.extend_from_slice(hash.as_slice());
    data.extend_from_slice(&expires_at.to_be_bytes());
    data.extend_from_slice(owner_signature);
    keccak256(data).0
}

/// The request frame the main phone shows its guardian. `owner_signature` is this phone's own
/// signature over the transaction, made through the signing sheet; it is checked here so a
/// request that could never execute is not sent.
///
/// # Errors
///
/// `NotAvailable` on a guardian's record or when `signer` is not the account of the record,
/// `BadParams` for a transaction on another chain than the pairing's, `BadSignature` when
/// `owner_signature` is not this account's signature over the transaction.
pub fn release_request(
    signer: &dyn PairSigner,
    record: &PairedRecord,
    tx: &SafeTx,
    owner_signature: &[u8; 65],
    expires_at: u64,
) -> Result<Frame, PairError> {
    if record.role != PairRole::Main {
        return Err(PairError::NotAvailable);
    }
    let own = address_of(&signer.public_key()?).ok_or(PairError::BadFrame)?;
    if own != record.own {
        return Err(PairError::NotAvailable);
    }
    if tx.chain_id != record.params.chain_id {
        return Err(PairError::BadParams);
    }
    let hash = safe_tx_hash(tx);
    if recover(&hash, owner_signature) != Some(record.own) {
        return Err(PairError::BadSignature);
    }
    let signature = signer.sign(&release_statement(
        &record.transcript,
        &hash,
        expires_at,
        owner_signature,
    ))?;
    Ok(Frame::SafeTxRequest {
        tx: tx.clone(),
        origin: PairRole::Main,
        expires_at,
        owner_signature: *owner_signature,
        signature,
    })
}

/// The request in `frame`, if the main phone this guardian paired with made it, for a vault
/// that records this phone as its guardian, and it has not expired. `vaults` are the vaults
/// native code pinned; `now` is this phone's own clock.
///
/// # Errors
///
/// `NotAvailable` on the main phone's record, `BadFrame` for any other kind of frame,
/// `Expired` for a request outside its window, `BadSignature` when the pairing signature or
/// the owner's signature does not match the fields, `BadParams` for a chain or vault this
/// phone does not guard.
pub fn verify_release_request(
    record: &PairedRecord,
    frame: &Frame,
    vaults: &[VaultRef],
    now: u64,
) -> Result<ReleaseRequest, PairError> {
    if record.role != PairRole::Guardian {
        return Err(PairError::NotAvailable);
    }
    let Frame::SafeTxRequest {
        tx,
        origin,
        expires_at,
        owner_signature,
        signature,
    } = frame
    else {
        return Err(PairError::BadFrame);
    };
    if *origin != PairRole::Main {
        return Err(PairError::BadFrame);
    }
    frame.check_fresh(now).map_err(|_| PairError::Expired)?;
    let hash = safe_tx_hash(tx);
    if !signed_by(
        &record.peer_pubkey,
        &release_statement(&record.transcript, &hash, *expires_at, owner_signature),
        signature,
    ) || recover(&hash, owner_signature) != Some(record.peer)
    {
        return Err(PairError::BadSignature);
    }
    let guarded = tx.chain_id == record.params.chain_id
        && vaults.iter().any(|vault| {
            vault.role == VaultRole::Guardian
                && vault.chain_id == tx.chain_id
                && vault.safe == tx.safe
                && vault.guardian == record.own
                && vault.owner == record.peer
        });
    if !guarded {
        return Err(PairError::BadParams);
    }
    Ok(ReleaseRequest {
        tx: tx.clone(),
        safe_tx_hash: hash.0,
        owner_signature: *owner_signature,
    })
}

/// The answer frame for the guardian's signature over `tx`. It is checked here, so a signature
/// by another key or over another transaction never leaves this phone.
///
/// # Errors
///
/// `NotAvailable` on the main phone's record, `BadSignature` when `signature` is not this
/// guardian's signature over `tx`.
pub fn release_reply(
    record: &PairedRecord,
    tx: &SafeTx,
    signature: &[u8; 65],
) -> Result<Frame, PairError> {
    if record.role != PairRole::Guardian {
        return Err(PairError::NotAvailable);
    }
    let hash = safe_tx_hash(tx);
    if recover(&hash, signature) != Some(record.own) {
        return Err(PairError::BadSignature);
    }
    Ok(Frame::Signature {
        safe_tx_hash: hash.0,
        signer: record.own,
        signature: *signature,
    })
}

/// The guardian's signature in `frame`, for the transaction this phone sent. It must be for the
/// hash this phone computed from its own copy of the fields and recover to the guardian the
/// pairing recorded; the frame's own claims about either count for nothing.
///
/// # Errors
///
/// `NotAvailable` on the guardian's record, `BadFrame` for any other kind of frame,
/// `BadSignature` for another transaction, another signer or a signature that does not match.
pub fn verify_release_reply(
    record: &PairedRecord,
    tx: &SafeTx,
    frame: &Frame,
) -> Result<SafeSignature, PairError> {
    if record.role != PairRole::Main {
        return Err(PairError::NotAvailable);
    }
    let Frame::Signature {
        safe_tx_hash: claimed,
        signer,
        signature,
    } = frame
    else {
        return Err(PairError::BadFrame);
    };
    let hash = safe_tx_hash(tx);
    let signer: Address = *signer;
    if *claimed != hash.0 || signer != record.peer || recover(&hash, signature) != Some(record.peer)
    {
        return Err(PairError::BadSignature);
    }
    Ok(SafeSignature {
        signer,
        signature: *signature,
    })
}
