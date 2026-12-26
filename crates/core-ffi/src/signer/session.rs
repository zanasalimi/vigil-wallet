use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, Mutex, PoisonError};

use alloy_primitives::Address;
use vigil_core::keys as core;
use vigil_core::signing::{ConfirmGate, PairSignerKey, PolicyGate, SignFailure};
use zeroize::Zeroizing;

use super::book::GuardianKey;
use super::errors::KeyError;
use super::hardware::{HardwareBinding, Native, SlotId};
use super::pairing::PairError;
use super::{KdfParams, Seed};
use crate::policy::{self, Inputs, Prepared, SignContext, SignError, SignRequest, Verdict};

/// Carries a password, so it has neither `Debug` nor `Clone`.
#[derive(uniffi::Enum)]
pub enum Confirmation {
    /// DER P-256 signature by the slot's presence key over `"VIGIL-CONFIRM-V1\n" ||
    /// confirm_digest`.
    Presence { signature: Vec<u8> },
    /// Native password entry, NFC UTF-8: re-derives the slot key and counts as an attempt.
    Password { password: Vec<u8> },
}

impl From<Confirmation> for core::Confirmation {
    fn from(confirmation: Confirmation) -> Self {
        match confirmation {
            Confirmation::Presence { signature } => Self::Presence { signature },
            Confirmation::Password { password } => Self::Password {
                password: Zeroizing::new(password),
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SealedPersona {
    pub slot: Vec<u8>,
    pub store: Vec<u8>,
}

impl From<core::SealedPersona> for SealedPersona {
    fn from(sealed: core::SealedPersona) -> Self {
        Self {
            slot: sealed.slot,
            store: sealed.store,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BackupWritten {
    pub file: Vec<u8>,
    pub slot_blob: Vec<u8>,
}

/// One answer of the guardian words check.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct WordAnswer {
    /// 0 to 11.
    pub position: u8,
    /// Index in the BIP-39 English list.
    pub word: u16,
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

    /// Runs `call` with the pairing signer for `key`, failing closed on a panic or a locked
    /// session. The signer never leaves the call.
    pub(super) fn with_pair_signer<T>(
        &self,
        key: PairSignerKey,
        call: impl FnOnce(&dyn vigil_core::pairing::PairSigner) -> Result<T, PairError>,
    ) -> Result<T, PairError> {
        catch_unwind(AssertUnwindSafe(|| {
            let guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            let session = guard.as_ref().ok_or(PairError::Locked)?;
            let signer = session.pairing_signer(key).map_err(PairError::from)?;
            call(&signer)
        }))
        .unwrap_or(Err(PairError::Internal))
    }

    /// Every address this phone's words control, for the self-guarding check.
    pub(super) fn own_keys(&self) -> Result<Vec<alloy_primitives::Address>, PairError> {
        self.with_open(PairError::Locked, PairError::Internal, |session| {
            session.own_keys().map_err(|_| PairError::Internal)
        })
    }

    /// Runs `call` on the open session with the caller's own error type, failing closed on a
    /// panic or a locked session.
    pub(super) fn with_open<T, E>(
        &self,
        locked: E,
        internal: E,
        call: impl FnOnce(&core::Session) -> Result<T, E>,
    ) -> Result<T, E> {
        catch_unwind(AssertUnwindSafe(|| {
            let guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            guard.as_ref().map_or(Err(locked), call)
        }))
        .unwrap_or(Err(internal))
    }

    /// Like [`Self::with_open`], for calls that change the open session.
    pub(super) fn with_open_mut<T, E>(
        &self,
        locked: E,
        internal: E,
        call: impl FnOnce(&mut core::Session) -> Result<T, E>,
    ) -> Result<T, E> {
        catch_unwind(AssertUnwindSafe(|| {
            let mut guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            guard.as_mut().map_or(Err(locked), call)
        }))
        .unwrap_or(Err(internal))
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
        request: &vigil_core::policy::SignRequest,
        gate: &G,
        confirmed: &[u8],
        confirmation: Confirmation,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, GatedSignError<G::Denied>> {
        let confirmation = core::Confirmation::from(confirmation);
        catch_unwind(AssertUnwindSafe(|| {
            let guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            let session = guard.as_ref().ok_or(GatedSignError::Locked)?;
            session
                .sign(request, gate, confirmed, &confirmation, &Native(hardware))
                .map_err(GatedSignError::Failed)
        }))
        .unwrap_or(Err(GatedSignError::Internal))
    }
}

/// What a failed gated signature means to the app.
pub(super) fn sign_error(error: GatedSignError<vigil_core::policy::SignError>) -> SignError {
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
            // A canceller call looks like any request for a vault this phone does not hold.
            SignFailure::NotPaired => refused(policy::ReasonCode::SafeNotPaired),
            SignFailure::AccountReserved => refused(policy::ReasonCode::AccountReserved),
            SignFailure::NotVaultOwner => refused(policy::ReasonCode::NotVaultOwner),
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
    fn prepare_listed(
        &self,
        inputs: &Inputs,
        signer: vigil_core::policy::Signer,
        entry: &vigil_core::wallets::WalletEntry,
    ) -> Result<Prepared, SignError> {
        let from = self.signer_address(signer)?;
        // The list keeps each entry's address beside its key; one that differs is a list
        // this persona did not write.
        if from != entry.address {
            return Err(SignError::Refused {
                reasons: vec![policy::ReasonCode::WalletNotListed],
            });
        }
        let mut prepared = inputs.prepare(from)?;
        prepared.summary.from.name = entry.name.as_str().to_owned();
        Ok(prepared)
    }

    /// The address the policy names as the sender of `request`.
    fn signer_address(&self, signer: vigil_core::policy::Signer) -> Result<Address, SignError> {
        catch_unwind(AssertUnwindSafe(|| {
            let guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
            let session = guard.as_ref().ok_or(SignError::Locked)?;
            if session.reserves_account_zero()
                && signer == (vigil_core::policy::Signer::Derived { index: 0 })
            {
                return Err(SignError::Refused {
                    reasons: vec![policy::ReasonCode::AccountReserved],
                });
            }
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
    ///
    /// The signer is wallet `request.wallet` of `wallets`, the list native read from its own
    /// sealed section: an unknown id is refused with `wallet_not_listed`, a watch entry with
    /// `watch_only`. The sheet's `from` names that wallet and the address of its key.
    pub fn prepare(
        &self,
        request: SignRequest,
        verdicts: Vec<Verdict>,
        context: SignContext,
        wallets: Vec<u8>,
    ) -> Result<Prepared, SignError> {
        crate::guard::guarded(|| {
            let (signer, entry) = super::wallets::resolve(&wallets, request.wallet())?;
            let inputs = Inputs::parse(&request, &verdicts, &context, signer)?;
            self.prepare_listed(&inputs, signer, &entry)
        })
    }

    /// Picks the option `chip_id` for `request` and prepares the sheet with it, as `prepare`
    /// does for the same wallet. The sheet therefore has the signer and address the
    /// confirmation digest covers, whichever wallet signs; the wallet's name is for display only. Put `intent` of the result in the
    /// context for `prepare` and `sign`.
    pub fn compare_choice(
        &self,
        request: SignRequest,
        verdicts: Vec<Verdict>,
        context: SignContext,
        wallets: Vec<u8>,
        chip_id: String,
    ) -> Result<policy::ChoiceResult, SignError> {
        crate::guard::guarded(|| {
            let (signer, entry) = super::wallets::resolve(&wallets, request.wallet())?;
            let mut inputs = Inputs::parse(&request, &verdicts, &context, signer)?;
            let from = self.signer_address(signer)?;
            let intent = vigil_core::policy::intent_for_choice(
                &inputs.request,
                from,
                policy::now()?,
                &inputs.context.vaults,
                &chip_id,
            )?;
            inputs.context.intent = Some(intent.clone());
            let prepared = self.prepare_listed(&inputs, signer, &entry)?;
            Ok(policy::choice_result(prepared, intent))
        })
    }

    /// Rebuilds the sheet from the same inputs and requires its `confirm_digest` to equal
    /// `confirmed`, then verifies the confirmation and signs. A blocked or refused outcome
    /// never signs, whatever was confirmed. Returns the signed transaction or the 65-byte
    /// `personal_sign` signature.
    #[allow(
        clippy::too_many_arguments,
        reason = "mirrors `prepare` plus the confirmation"
    )]
    pub fn sign(
        &self,
        request: SignRequest,
        verdicts: Vec<Verdict>,
        context: SignContext,
        wallets: Vec<u8>,
        confirmed: Vec<u8>,
        confirmation: Confirmation,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, SignError> {
        crate::guard::guarded(|| {
            let (signer, _) = super::wallets::resolve(&wallets, request.wallet())?;
            let inputs = Inputs::parse(&request, &verdicts, &context, signer)?;
            inputs.with_environment(|verdicts, anchor, now| {
                let gate = PolicyGate {
                    verdicts,
                    context: &inputs.context,
                    anchor,
                    now,
                    confirmed: &confirmed,
                };
                self.sign_confirmed(&inputs.request, &gate, &confirmed, confirmation, hardware)
                    .map_err(sign_error)
            })
        })
    }

    pub fn slot(&self) -> Result<SlotId, KeyError> {
        self.with(|session| Ok(session.slot().into()))
    }

    /// Whether wallet account 0 is kept as the legacy guardian key of an install that was a
    /// guardian. Wallet accounts then start at 1.
    pub fn reserves_account_zero(&self) -> Result<bool, KeyError> {
        self.with(|session| Ok(session.reserves_account_zero()))
    }

    /// Reserves wallet account 0 as the legacy guardian key after `recover_vault` found a
    /// vault it guards. `guardian` is that vault's guardian; anything but this persona's
    /// account 0 is `NotAvailable`, so account 0 is never taken from the wallet for a vault it
    /// does not guard. Returns the resealed slot, or `None` when it was reserved already.
    pub fn reserve_account_zero(&self, guardian: String) -> Result<Option<Vec<u8>>, KeyError> {
        let guardian = crate::policy::parse_address(&guardian);
        self.with(|session| {
            let guardian = guardian.map_err(|_| core::KeyError::NotAvailable)?;
            session.reserve_legacy_guardian(guardian)
        })
    }

    /// The slot blob to store once after the first unlock of a slot from an older version, in
    /// the same sealed write as the rest of the persona's migration; `None` when there is none.
    pub fn migrated_slot(&self) -> Result<Option<Vec<u8>>, KeyError> {
        self.with(core::Session::migrated_slot)
    }

    /// Counted password check, then the 12 guardian recovery words as UTF-8 separated by
    /// spaces, for the native words window only. The native module asks for presence first.
    pub fn reveal_guardian_words(
        &self,
        password: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError> {
        let password = Zeroizing::new(password);
        self.with(|session| {
            session
                .reveal_guardian_words(&password, &Native(hardware))
                .map(|words| words.as_bytes().to_vec())
        })
    }

    /// The three-word check: three distinct positions from 0 to 11, each with the index of
    /// the word the user picked. `IndexOutOfRange` for anything else.
    pub fn check_guardian_words(&self, answers: Vec<WordAnswer>) -> Result<bool, KeyError> {
        let answers: Vec<(u8, u16)> = answers
            .iter()
            .map(|answer| (answer.position, answer.word))
            .collect();
        self.with(|session| session.check_guardian_words(&answers))
    }

    /// Replaces this persona's guardian entropy with the one `words` encode and returns the
    /// resealed slot. `GuardingActive` while a pairing in `book` uses a key from the current words, and
    /// `NotAvailable` for a book that cannot be read.
    pub fn restore_guardian_entropy(
        &self,
        words: Arc<Seed>,
        book: Vec<u8>,
    ) -> Result<Vec<u8>, KeyError> {
        let book =
            vigil_core::pairing::PairingBook::decode(&book).map_err(|_| KeyError::NotAvailable)?;
        self.with(|session| session.restore_guardian_entropy(&words.entropy, &book))
    }

    /// The guardian address `key` signs from.
    pub fn guardian_address(&self, key: GuardianKey) -> Result<String, KeyError> {
        self.with(|session| {
            session
                .guardian_address(key.into())
                .map(|address| address.to_checksum(None))
        })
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

    /// The slot was opened with a PIN from before passwords: the app runs the required
    /// password step, with `current` `None`, before anything else.
    pub fn must_set_password(&self) -> Result<bool, KeyError> {
        self.with(|session| Ok(session.must_set_password()))
    }

    /// Re-seals this slot under `new_password`. `current` is checked first (a counted attempt);
    /// `None` only in a session a legacy PIN opened. Refused with `PasswordsEqual` if
    /// `new_password` opens `other_slot`, a check that always runs. Returns the slot blob.
    pub fn change_password(
        &self,
        current: Option<Vec<u8>>,
        new_password: Vec<u8>,
        other_slot: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError> {
        let current = current.map(Zeroizing::new);
        let new_password = Zeroizing::new(new_password);
        self.with(|session| {
            session.change_password(
                current.as_deref().map(Vec::as_slice),
                &new_password,
                &other_slot,
                &Native(hardware),
            )
        })
    }

    /// Sets the second password, from either persona: the other slot gets this slot's one-way
    /// derivatives, a fresh persona key and an empty store under `new_password`. `current` as
    /// for `change_password`. `PasswordsEqual` when `new_password` opens this slot.
    pub fn seal_other(
        &self,
        current: Option<Vec<u8>>,
        new_password: Vec<u8>,
        presence_key: Option<Vec<u8>>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<SealedPersona, KeyError> {
        let current = current.map(Zeroizing::new);
        let new_password = Zeroizing::new(new_password);
        self.with(|session| {
            session
                .seal_other(
                    current.as_deref().map(Vec::as_slice),
                    &new_password,
                    presence_key.as_deref(),
                    &Native(hardware),
                )
                .map(SealedPersona::from)
        })
    }

    /// Removes the second password: the other slot gets the same content as `seal_other`
    /// writes, under a key nobody keeps. `current` is checked first (a counted attempt).
    pub fn clear_other(
        &self,
        current: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<SealedPersona, KeyError> {
        let current = Zeroizing::new(current);
        self.with(|session| {
            session
                .clear_other(&current, &Native(hardware))
                .map(SealedPersona::from)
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

    /// Counted password check, then seals a new presence public key into this slot; `None`
    /// leaves the password as the only confirmation. Returns the slot blob.
    pub fn replace_presence_key(
        &self,
        password: Vec<u8>,
        presence_key: Option<Vec<u8>>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError> {
        let password = Zeroizing::new(password);
        self.with(|session| {
            session.replace_presence_key(&password, presence_key.as_deref(), &Native(hardware))
        })
    }

    /// Counted password check, then this slot's own entropy as packed word indices.
    pub fn reveal_seed(
        &self,
        password: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError> {
        let password = Zeroizing::new(password);
        self.with(|session| {
            session
                .reveal_seed(&password, &Native(hardware))
                .map(|indices| indices.to_vec())
        })
    }

    /// Seals this slot's backup section from the slot and its sealed persona store. `file`
    /// `None` creates a new file that replaces any existing one; `Some` updates this slot's
    /// section (`NotAvailable` if this slot has none yet) and keeps the file's KDF parameters.
    /// Always tries the passphrase as this slot's password (a counted attempt) and against the other
    /// section, and refuses with `PassphraseInUse` if either opens. `wallets` is the stored
    /// wallet list; one that does not decode is `Corrupted`.
    pub fn backup_seal(
        &self,
        passphrase: Vec<u8>,
        params: KdfParams,
        file: Option<Vec<u8>>,
        store: Vec<u8>,
        wallets: Vec<u8>,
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
                    &wallets,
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
    pub fn backup_update(
        &self,
        file: Vec<u8>,
        store: Vec<u8>,
        wallets: Vec<u8>,
    ) -> Result<Vec<u8>, KeyError> {
        self.with(|session| session.backup_update(&file, &store, &wallets))
    }

    pub fn lock(&self) {
        // A poisoned lock still holds the secrets, so it is emptied like any other.
        *self.inner.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}
