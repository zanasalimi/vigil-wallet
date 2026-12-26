//! A release request checked against the pairing that holds the vault's pin. The ticket it
//! yields is the only way to the guardian's answer, and it names that pairing and that vault,
//! so a request from one owner can never get a signature for another owner's vault.

use super::{BookPairing, PairingBook, PairingId, VaultKey, VaultRole};
use crate::pairing::{Frame, PairError, ReleaseRequest, verify_release_request};
use crate::vault::{recover, safe_tx_hash};

/// A release request that passed every check, bound to the pairing it came through. Only the
/// core makes one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReleaseTicket {
    pairing: PairingId,
    vault: VaultKey,
    expires_at: u64,
    request: ReleaseRequest,
}

impl ReleaseTicket {
    #[must_use]
    pub fn pairing(&self) -> PairingId {
        self.pairing
    }

    #[must_use]
    pub fn vault(&self) -> VaultKey {
        self.vault
    }

    #[must_use]
    pub fn expires_at(&self) -> u64 {
        self.expires_at
    }

    /// What the guardian shows and signs.
    #[must_use]
    pub fn request(&self) -> &ReleaseRequest {
        &self.request
    }
}

impl PairingBook {
    /// The request in `frame`, if this persona guards its vault and the owner of the pairing
    /// that holds the vault's pin made it, within its window. `now` is this phone's clock.
    ///
    /// # Errors
    ///
    /// `BadFrame` for any other frame, `BadParams` for a vault this persona does not guard,
    /// otherwise as [`verify_release_request`] against that pairing alone.
    pub fn verify_release_request(
        &self,
        frame: &Frame,
        now: u64,
    ) -> Result<ReleaseTicket, PairError> {
        let Frame::SafeTxRequest { tx, expires_at, .. } = frame else {
            return Err(PairError::BadFrame);
        };
        let vault = VaultKey {
            chain_id: tx.chain_id,
            safe: tx.safe,
        };
        let (pin, pairing) = self.guarded(vault).map_err(|_| PairError::BadParams)?;
        let request = verify_release_request(
            &pairing.record(),
            frame,
            &[pin.with_role(VaultRole::Guardian)],
            now,
        )?;
        Ok(ReleaseTicket {
            pairing: pairing.id,
            vault,
            expires_at: *expires_at,
            request,
        })
    }

    /// The answer frame with the guardian's `signature` over the ticket's transaction, while
    /// the ticket's pairing still guards its vault and the ticket has not expired.
    ///
    /// # Errors
    ///
    /// `NotAvailable` when the pairing no longer guards the vault, `Expired` past the ticket's
    /// window, `BadSignature` for a signature that is not this vault's guardian's over exactly
    /// that transaction.
    pub fn release_reply(
        &self,
        ticket: &ReleaseTicket,
        signature: &[u8; 65],
        now: u64,
    ) -> Result<Frame, PairError> {
        let (pin, pairing): (_, BookPairing) = self
            .guarded(ticket.vault)
            .map_err(|_| PairError::NotAvailable)?;
        if pairing.id != ticket.pairing {
            return Err(PairError::NotAvailable);
        }
        if now > ticket.expires_at {
            return Err(PairError::Expired);
        }
        let hash = safe_tx_hash(&ticket.request.tx);
        if hash.0 != ticket.request.safe_tx_hash || recover(&hash, signature) != Some(pin.guardian)
        {
            return Err(PairError::BadSignature);
        }
        Ok(Frame::Signature {
            safe_tx_hash: hash.0,
            signer: pin.guardian,
            signature: *signature,
        })
    }
}
