use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, Mutex, PoisonError};

use alloy_primitives::Address;
use vigil_core::keys as core;
use vigil_core::signing::{ConfirmGate, PolicyGate, SignFailure};
use zeroize::Zeroizing;

use super::errors::KeyError;
use super::hardware::{HardwareBinding, Native, SlotId};
use super::pairing::PairError;
use super::{KdfParams, Seed, SlotMode};
use crate::policy::{self, Inputs, Prepared, SignContext, SignError, SignRequest, Verdict};

/// Carries a PIN, so it has neither `Debug` nor `Clone`.
#[derive(uniffi::Enum)]
pub enum Confirmation {
    /// DER P-256 signature by the slot's presence key over `"VIGIL-CONFIRM-V1\n" ||
    /// confirm_digest`.
    Presence { signature: Vec<u8> },
    /// Native PIN pad: re-derives the slot key and counts as an attempt.
    Pin { pin: Vec<u8> },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SealedPersona {
    pub slot: Vec<u8>,
    pub store: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ImportedKey {
    pub slot: u8,
    pub address: String,
}

impl From<core::ImportedKey> for ImportedKey {
    fn from(key: core::ImportedKey) -> Self {
        Self {
            slot: key.slot,
            address: key.address,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct KeyImported {
    pub key: ImportedKey,
    pub slot_blob: Vec<u8>,
}

impl From<core::KeyImported> for KeyImported {
    fn from(imported: core::KeyImported) -> Self {
        Self {
            key: imported.key.into(),
            slot_blob: imported.slot_blob,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BackupWritten {
    pub file: Vec<u8>,
    pub slot_blob: Vec<u8>,
}

/// Why a signature was not released through [`Session::sign_confirmed`].
#[derive(Debug, PartialEq, Eq)]
pub enum GatedSignError<D> {
    Locked,
    Failed(SignFailure<D>),
    Internal,
}

/// Decrypted slot contents. Zeroized on `lock` and on drop. After `lock`, every method returns
/// `Locked`. Methods that return a slot blob have re-sealed this slot; the native module stores
/// it and rewraps both slots.
#[derive(uniffi::Object)]
pub struct Session {
    inner: Mutex<Option<core::Session>>,
}

impl Session {
    pub(super) fn new(session: core::Session) -> Self {
        Self {
            inner: Mutex::new(Some(session)),
        }
    }

    /// Runs `call` with the pairing signer this session offers for `role`, failing closed on a
    /// panic or a locked session. The signer never leaves the call.
    pub(super) fn with_pair_signer<T>(
        &self,
        role: vigil_core::pairing::PairRole,
        account: u32,
        call: impl FnOnce(&dyn vigil_core::pairing::PairSigner) -> Result<T, PairError>,
    ) -> Result<T, PairError> {
        catch_unwind(AssertUnwindSafe(|| {
            let guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            let session = guard.as_ref().ok_or(PairError::Locked)?;
            let signer = session
                .pairing_signer(role, account)
                .map_err(PairError::from)?;
            call(&signer)
        }))
        .unwrap_or(Err(PairError::Internal))
    }

    /// Runs `call` on the open session, failing closed on a panic or a locked session.
    pub(super) fn with<T>(
        &self,
        call: impl FnOnce(&mut core::Session) -> Result<T, core::KeyError>,
    ) -> Result<T, KeyError> {
        catch_unwind(AssertUnwindSafe(|| {
            let mut guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            let session = guard.as_mut().ok_or(KeyError::Locked)?;
            call(session).map_err(KeyError::from)
        }))
        .unwrap_or(Err(KeyError::Internal))
    }

    /// Rebuilds the sheet through `gate` and signs only if it equals `confirmed`; see
    /// [`core::Session::sign`]. The exported `sign` wraps this with the policy layer's gate.
    pub fn sign_confirmed<G: ConfirmGate>(
        &self,
        request: &SignRequest,
        gate: &G,
        confirmed: &[u8],
        confirmation: Confirmation,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, GatedSignError<G::Denied>> {
        let confirmation = match confirmation {
            Confirmation::Presence { signature } => core::Confirmation::Presence { signature },
            Confirmation::Pin { pin } => core::Confirmation::Pin {
                pin: Zeroizing::new(pin),
            },
        };
        // `sign` has parsed the request already; a caller that skipped it and passes a
        // malformed one gets `Internal` rather than a signature.
        let Ok(request) = vigil_core::policy::SignRequest::try_from(request) else {
            return Err(GatedSignError::Internal);
        };
        catch_unwind(AssertUnwindSafe(|| {
            let guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            let session = guard.as_ref().ok_or(GatedSignError::Locked)?;
            session
                .sign(&request, gate, confirmed, &confirmation, &Native(hardware))
                .map_err(GatedSignError::Failed)
        }))
        .unwrap_or(Err(GatedSignError::Internal))
    }
}

/// What a failed gated signature means to the app.
fn sign_error(error: GatedSignError<vigil_core::policy::SignError>) -> SignError {
    use vigil_core::signing::SignatureError;
    let refused = |reason| SignError::Refused {
        reasons: vec![reason],
    };
    match error {
        GatedSignError::Locked => SignError::Locked,
        GatedSignError::Internal => SignError::Internal,
        GatedSignError::Failed(failure) => match failure {
            SignFailure::Denied(denied) => denied.into(),
            SignFailure::ConfirmationInvalid => SignError::ConfirmationInvalid,
            // A guardian install refuses what it never signs the way it refuses a Safe that is
            // not its own, so its decoy and a request for a stranger look alike.
            SignFailure::NotPaired => refused(policy::ReasonCode::SafeNotPaired),
            SignFailure::Key(core::KeyError::IndexOutOfRange) => {
                refused(policy::ReasonCode::MalformedInput)
            }
            SignFailure::Key(_) | SignFailure::Signature(SignatureError::InvalidKey) => {
                SignError::Internal
            }
            SignFailure::Signature(SignatureError::ChainMismatch) => {
                refused(policy::ReasonCode::ChainIdMismatch)
            }
            SignFailure::Signature(SignatureError::UnsupportedTransaction) => {
                refused(policy::ReasonCode::UnsupportedTransactionType)
            }
            SignFailure::Signature(SignatureError::MalformedTransaction) => {
                refused(policy::ReasonCode::MalformedInput)
            }
            SignFailure::TypedDataUnreadable | SignFailure::VaultUnreadable => {
                refused(policy::ReasonCode::MalformedInput)
            }
        },
    }
}

impl Session {
    /// The address the policy names as the sender of `request`.
    fn signer_address(&self, signer: vigil_core::policy::Signer) -> Result<Address, SignError> {
        catch_unwind(AssertUnwindSafe(|| {
            let guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            let session = guard.as_ref().ok_or(SignError::Locked)?;
            session.signer_address(signer).map_err(|error| match error {
                core::KeyError::IndexOutOfRange => SignError::Refused {
                    reasons: vec![policy::ReasonCode::MalformedInput],
                },
                _ => SignError::Internal,
            })
        }))
        .unwrap_or(Err(SignError::Internal))
    }
}

#[uniffi::export]
impl Session {
    /// Builds the sheet for `request` from its bytes, the verdicts that count for this
    /// signer's address and the context. Returns `Ok` with a blocked outcome whenever a
    /// summary can be built, refusals included; `Err(Refused)` only when the bytes cannot be
    /// decoded at all or an input is malformed.
    pub fn prepare(
        &self,
        request: SignRequest,
        verdicts: Vec<Verdict>,
        context: SignContext,
    ) -> Result<Prepared, SignError> {
        crate::guard::guarded(|| {
            let inputs = Inputs::parse(&request, &verdicts, &context)?;
            let from = self.signer_address(inputs.request.signer())?;
            inputs.prepare(from)
        })
    }

    /// Rebuilds the sheet from the same inputs and requires its `confirm_digest` to equal
    /// `confirmed`, then verifies the confirmation and signs. A blocked or refused outcome
    /// never signs, whatever was confirmed. Returns the signed transaction or the 65-byte
    /// `personal_sign` signature.
    pub fn sign(
        &self,
        request: SignRequest,
        verdicts: Vec<Verdict>,
        context: SignContext,
        confirmed: Vec<u8>,
        confirmation: Confirmation,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, SignError> {
        crate::guard::guarded(|| {
            let inputs = Inputs::parse(&request, &verdicts, &context)?;
            inputs.with_environment(|verdicts, anchor, now| {
                let gate = PolicyGate {
                    verdicts,
                    context: &inputs.context,
                    anchor,
                    now,
                    confirmed: &confirmed,
                };
                self.sign_confirmed(&request, &gate, &confirmed, confirmation, hardware)
                    .map_err(sign_error)
            })
        })
    }

    pub fn slot(&self) -> Result<SlotId, KeyError> {
        self.with(|session| Ok(session.slot().into()))
    }

    /// Wallet or guardian, fixed when the install was provisioned. A decoy persona reports the
    /// same mode as the real one.
    pub fn slot_mode(&self) -> Result<SlotMode, KeyError> {
        self.with(|session| Ok(session.mode().into()))
    }

    /// EIP-55 address at `m/44'/60'/0'/0/index`; index below 2^31.
    pub fn address(&self, index: u32) -> Result<String, KeyError> {
        self.with(|session| session.address(index))
    }

    /// Persona store: decrypts to the CBOR document.
    pub fn store_open(&self, sealed: Vec<u8>) -> Result<Vec<u8>, KeyError> {
        self.with(|session| {
            session
                .store_open(&sealed)
                .map(|document| document.to_vec())
        })
    }

    /// Persona store: seals a document to the fixed size.
    pub fn store_seal(&self, document: Vec<u8>) -> Result<Vec<u8>, KeyError> {
        self.with(|session| session.store_seal(&document))
    }

    /// Re-seals this slot. Refused if `new_pin` opens `other_slot`; the check is a counted
    /// attempt.
    pub fn change_pin(
        &self,
        new_pin: Vec<u8>,
        other_slot: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError> {
        let new_pin = Zeroizing::new(new_pin);
        self.with(|session| session.change_pin(&new_pin, &other_slot, &Native(hardware)))
    }

    /// Slot A only (`NotAvailable` in B): seals the decoy persona under a duress PIN.
    pub fn seal_decoy(
        &self,
        duress_pin: Vec<u8>,
        presence_key_b: Option<Vec<u8>>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<SealedPersona, KeyError> {
        let duress_pin = Zeroizing::new(duress_pin);
        self.with(|session| {
            session
                .seal_decoy(&duress_pin, presence_key_b.as_deref(), &Native(hardware))
                .map(|sealed| SealedPersona {
                    slot: sealed.slot,
                    store: sealed.store,
                })
        })
    }

    /// Slot key, for wrapping under the biometric key when the user enrols this slot.
    pub fn biometric_key(&self) -> Result<Vec<u8>, KeyError> {
        self.with(|session| Ok(session.biometric_key().to_vec()))
    }

    /// The presence public key sealed in this slot, if any.
    pub fn presence_key(&self) -> Result<Option<Vec<u8>>, KeyError> {
        self.with(|session| Ok(session.presence_key()))
    }

    /// Counted PIN check, then seals a new presence public key into this slot; `None` leaves
    /// the PIN as the only confirmation. Returns the slot blob.
    pub fn replace_presence_key(
        &self,
        pin: Vec<u8>,
        presence_key: Option<Vec<u8>>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError> {
        let pin = Zeroizing::new(pin);
        self.with(|session| {
            session.replace_presence_key(&pin, presence_key.as_deref(), &Native(hardware))
        })
    }

    /// Counted PIN check, then this slot's own entropy as packed word indices.
    pub fn reveal_seed(
        &self,
        pin: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError> {
        let pin = Zeroizing::new(pin);
        self.with(|session| {
            session
                .reveal_seed(&pin, &Native(hardware))
                .map(|indices| indices.to_vec())
        })
    }

    pub fn imported_keys(&self) -> Result<Vec<ImportedKey>, KeyError> {
        self.with(|session| {
            Ok(session
                .imported_keys()?
                .into_iter()
                .map(ImportedKey::from)
                .collect())
        })
    }

    /// A 32-byte secp256k1 scalar; at most 8 per slot.
    pub fn import_key(&self, private_key: Vec<u8>) -> Result<KeyImported, KeyError> {
        let private_key = Zeroizing::new(private_key);
        self.with(|session| session.import_key(&private_key).map(KeyImported::from))
    }

    /// Imports only the key at `m/44'/60'/0'/0/0` of another recovery phrase.
    pub fn import_key_from_seed(&self, seed: Arc<Seed>) -> Result<KeyImported, KeyError> {
        self.with(|session| {
            session
                .import_key_from_seed(&seed.entropy)
                .map(KeyImported::from)
        })
    }

    /// Counted PIN check first, because the key may exist nowhere else. Returns the slot blob.
    pub fn remove_imported_key(
        &self,
        slot: u8,
        pin: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError> {
        let pin = Zeroizing::new(pin);
        self.with(|session| session.remove_imported_key(slot, &pin, &Native(hardware)))
    }

    /// Seals this slot's backup section from the slot and its sealed persona store. `file`
    /// `None` creates a new file that replaces any existing one; `Some` updates this slot's
    /// section (`NotAvailable` if this slot has none yet) and keeps the file's KDF parameters.
    /// Always tries the passphrase as this slot's PIN (a counted attempt) and against the other
    /// section, and refuses with `PassphraseInUse` if either opens.
    pub fn backup_seal(
        &self,
        passphrase: Vec<u8>,
        params: KdfParams,
        file: Option<Vec<u8>>,
        store: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<BackupWritten, KeyError> {
        let passphrase = Zeroizing::new(passphrase);
        self.with(|session| {
            session
                .backup_seal(
                    &passphrase,
                    &params.into(),
                    file.as_deref(),
                    &store,
                    &Native(hardware),
                )
                .map(|written| BackupWritten {
                    file: written.file,
                    slot_blob: written.slot_blob,
                })
        })
    }

    /// Rewrites this slot's section with its stored section key after imports or list changes.
    /// `NotAvailable` if this slot has no backup.
    pub fn backup_update(&self, file: Vec<u8>, store: Vec<u8>) -> Result<Vec<u8>, KeyError> {
        self.with(|session| session.backup_update(&file, &store))
    }

    pub fn lock(&self) {
        // A poisoned lock still holds the secrets, so it is emptied like any other.
        *self.inner.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}
