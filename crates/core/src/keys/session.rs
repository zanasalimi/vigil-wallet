use p256::PublicKey;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use super::guardian::GuardianEntropy;
use super::kdf::{self, KdfParams, Kek};
use super::password::normalised;
use super::slot::{self, AccountZero, BackupLink, SecretKey, SlotContents};
use super::store::{self, EMPTY_DOCUMENT};
use super::{Hardware, KeyError, SlotId, fill_random, validate_for_set};
use crate::derivation::{DerivationError, Entropy};
use crate::signing;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportedKey {
    pub slot: u8,
    pub address: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyImported {
    pub key: ImportedKey,
    pub slot_blob: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SealedPersona {
    pub slot: Vec<u8>,
    pub store: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupWritten {
    pub file: Vec<u8>,
    pub slot_blob: Vec<u8>,
}

/// How a signature is confirmed: the presence key's DER signature, or the password re-derived.
pub enum Confirmation {
    Presence { signature: Vec<u8> },
    Password { password: Zeroizing<Vec<u8>> },
}

/// A slot's decrypted contents with the key that seals them. Dropping it zeroizes everything.
///
/// Every function that takes a password is a counted attempt: the native module persists the
/// attempt counter before calling it.
pub struct Session {
    pub(crate) slot: SlotId,
    pub(crate) contents: SlotContents,
    pub(crate) kek: Kek,
    pub(crate) salt: [u8; 16],
    pub(crate) params: KdfParams,
    /// Opened with a secret that would not be accepted as a new password: a PIN from before
    /// passwords. Fixed for the session's life.
    opened_with_legacy_secret: bool,
    password_set: bool,
    /// Read from an older content version and given its guardian entropy on opening; the
    /// first sealed write stores it.
    pub(crate) upgraded: bool,
}

pub(crate) fn parse_presence_key(bytes: &[u8]) -> Result<[u8; 65], KeyError> {
    let key: [u8; 65] = bytes.try_into().map_err(|_| KeyError::InvalidPresenceKey)?;
    PublicKey::from_sec1_bytes(&key).map_err(|_| KeyError::InvalidPresenceKey)?;
    Ok(key)
}

fn derivation_error(error: DerivationError) -> KeyError {
    match error {
        DerivationError::IndexOutOfRange => KeyError::IndexOutOfRange,
        DerivationError::InvalidEntropyLength => KeyError::InvalidEntropy,
        _ => KeyError::Internal,
    }
}

impl Session {
    /// A slot from before guardian entropy gets one here, from the system RNG in either slot:
    /// slot B cannot read slot A, so its one-way derivative replaces it the next time the second
    /// password is set.
    pub(crate) fn new(
        slot: SlotId,
        mut contents: SlotContents,
        kek: Kek,
        salt: [u8; 16],
        params: KdfParams,
        opened_with_legacy_secret: bool,
    ) -> Result<Self, KeyError> {
        let upgraded = contents.guardian.is_none();
        if upgraded {
            contents.guardian = Some(GuardianEntropy::generate()?);
        }
        Ok(Self {
            slot,
            contents,
            kek,
            salt,
            params,
            opened_with_legacy_secret,
            password_set: false,
            upgraded,
        })
    }

    /// The slot was opened with a PIN from before passwords and no password has been set in this
    /// session yet. The app then runs the required password step before anything else.
    pub fn must_set_password(&self) -> bool {
        self.opened_with_legacy_secret && !self.password_set
    }

    /// The re-authorisation behind changing the password and setting or removing the second
    /// one. `None` is accepted only in a session that a legacy PIN opened, where the PIN was
    /// entered moments ago and the migration asks only for the new password.
    pub(crate) fn authorise(
        &self,
        current: Option<&[u8]>,
        hardware: &dyn Hardware,
    ) -> Result<(), KeyError> {
        match current {
            Some(password) => self.check_password(password, hardware),
            None if self.opened_with_legacy_secret => Ok(()),
            None => Err(KeyError::WrongPin),
        }
    }

    pub fn slot(&self) -> SlotId {
        self.slot
    }

    /// Whether wallet account 0 is the legacy guardian key of an install that was a guardian.
    /// Wallet accounts then start at 1.
    pub fn reserves_account_zero(&self) -> bool {
        self.contents.account_zero == AccountZero::ReservedForGuarding
    }

    /// The slot blob to store once after opening a slot from an older content version, in the
    /// same write as the rest of the persona's migration; `None` when there is nothing to store.
    pub fn migrated_slot(&mut self) -> Result<Option<Vec<u8>>, KeyError> {
        if !self.upgraded {
            return Ok(None);
        }
        let blob = self.seal()?;
        self.upgraded = false;
        Ok(Some(blob))
    }

    pub(crate) fn guardian(&self) -> Result<&GuardianEntropy, KeyError> {
        self.contents.guardian.as_ref().ok_or(KeyError::Internal)
    }

    pub(crate) fn entropy(&self) -> Result<Entropy, KeyError> {
        Entropy::from_bytes(&self.contents.entropy).map_err(derivation_error)
    }

    /// EIP-55 address at `m/44'/60'/0'/0/index`.
    pub fn address(&self, index: u32) -> Result<String, KeyError> {
        let address = self
            .entropy()?
            .wallet()
            .address(index)
            .map_err(derivation_error)?;
        Ok(address.to_checksum(None))
    }

    /// The slot sealed again with a fresh nonce.
    pub(crate) fn seal(&self) -> Result<Vec<u8>, KeyError> {
        slot::seal(
            &self.contents,
            &self.kek,
            &self.salt,
            &self.params,
            self.slot,
        )
    }

    pub fn store_open(&self, sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>, KeyError> {
        store::open_store(&self.contents.persona_key, self.slot, sealed)
    }

    pub fn store_seal(&self, document: &[u8]) -> Result<Vec<u8>, KeyError> {
        store::seal_store(&self.contents.persona_key, self.slot, document)
    }

    /// Slot key for wrapping under the biometric key.
    pub fn biometric_key(&self) -> Zeroizing<Vec<u8>> {
        Zeroizing::new(self.kek.as_bytes().to_vec())
    }

    pub fn presence_key(&self) -> Option<Vec<u8>> {
        self.contents.presence_key.map(|key| key.to_vec())
    }

    /// The password check behind every operation that must be re-authorised: the key derived
    /// from the password must equal the one that opened this slot.
    pub(crate) fn check_password(
        &self,
        password: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<(), KeyError> {
        let password = normalised(password).map_err(|_| KeyError::WrongPin)?;
        let derived = kdf::derive_kek(&password, &self.salt, &self.params, self.slot, hardware)?;
        if derived.matches(&self.kek) {
            Ok(())
        } else {
            Err(KeyError::WrongPin)
        }
    }

    /// Re-seals this slot under a key derived from `new_password` with a fresh salt, after
    /// [`Self::authorise`] with `current`. Refused with `PasswordsEqual` if `new_password` also
    /// opens `other_slot`; that check always runs, so the call costs the same either way.
    pub fn change_password(
        &mut self,
        current: Option<&[u8]>,
        new_password: &[u8],
        other_slot: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<Vec<u8>, KeyError> {
        self.authorise(current, hardware)?;
        validate_for_set(new_password)?;
        let new_password = normalised(new_password)?;
        let other_id = self.slot.other();
        let other = slot::parse_header(other_slot).map_err(|_| KeyError::Corrupted)?;
        let mut new_salt = [0u8; 16];
        fill_random(&mut new_salt)?;
        let (against_other, for_self) = kdf::argon2id_both(
            (&new_password, &other.salt, other.params),
            (&new_password, &new_salt, self.params),
        );
        let against_other = against_other?;
        let for_self = for_self?;
        let other_kek = kdf::finish_kek(&against_other, &other.salt, other_id, hardware)?;
        let new_kek = kdf::finish_kek(&for_self, &new_salt, self.slot, hardware)?;
        let equals_other = other.open(&other_kek, other_id).is_some();
        if equals_other {
            return Err(KeyError::PasswordsEqual);
        }
        self.kek = new_kek;
        self.salt = new_salt;
        self.password_set = true;
        self.seal()
    }

    /// Sets the second password: seals the other slot under `new_password` with this slot's
    /// one-way derivatives, a fresh persona data key and an empty store, after
    /// [`Self::authorise`] with `current`. The same code runs from either slot, so from the
    /// second persona it replaces the first one on this phone. Refused with `PasswordsEqual`
    /// when `new_password` opens this slot; that check always runs.
    pub fn seal_other(
        &self,
        current: Option<&[u8]>,
        new_password: &[u8],
        presence_key: Option<&[u8]>,
        hardware: &dyn Hardware,
    ) -> Result<SealedPersona, KeyError> {
        self.authorise(current, hardware)?;
        validate_for_set(new_password)?;
        let new_password = normalised(new_password)?;
        let presence_key = presence_key.map(parse_presence_key).transpose()?;
        let other_id = self.slot.other();
        let mut other_salt = [0u8; 16];
        fill_random(&mut other_salt)?;
        let (against_self, for_other) = kdf::argon2id_both(
            (&new_password, &self.salt, self.params),
            (&new_password, &other_salt, self.params),
        );
        let against_self = against_self?;
        let for_other = for_other?;
        let same_as_own = kdf::finish_kek(&against_self, &self.salt, self.slot, hardware)?;
        let other_kek = kdf::finish_kek(&for_other, &other_salt, other_id, hardware)?;
        if same_as_own.matches(&self.kek) {
            return Err(KeyError::PasswordsEqual);
        }
        self.seal_other_persona(presence_key, &other_kek, &other_salt)
    }

    /// Removes the second password: the other slot gets the same content as
    /// [`Self::seal_other`] writes, under a random key that is dropped here, so nothing opens it.
    pub fn clear_other(
        &self,
        current: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<SealedPersona, KeyError> {
        self.check_password(current, hardware)?;
        let mut other_salt = [0u8; 16];
        fill_random(&mut other_salt)?;
        self.seal_other_persona(None, &Kek::random()?, &other_salt)
    }

    fn seal_other_persona(
        &self,
        presence_key: Option<[u8; 65]>,
        kek: &Kek,
        salt: &[u8; 16],
    ) -> Result<SealedPersona, KeyError> {
        let other_id = self.slot.other();
        let decoy = self.entropy()?.decoy().map_err(derivation_error)?;
        let mut contents = new_contents(
            decoy.as_bytes(),
            presence_key,
            self.contents.account_zero,
            self.guardian()?.decoy()?,
        )?;
        contents.no_discovery = true;
        // The other persona's backup section is the one this slot does not use, so the two
        // personas can share a file without ever writing the same section.
        let own = self.contents.backup.as_ref().ok_or(KeyError::Internal)?;
        contents.backup = Some(BackupLink {
            key: None,
            salt: [0; 16],
            index: own.index ^ 1,
        });
        let store = store::seal_store(&contents.persona_key, other_id, EMPTY_DOCUMENT)?;
        let slot = slot::seal(&contents, kek, salt, &self.params, other_id)?;
        Ok(SealedPersona { slot, store })
    }

    /// Counted password check, then seals a new presence public key into this slot.
    pub fn replace_presence_key(
        &mut self,
        password: &[u8],
        presence_key: Option<&[u8]>,
        hardware: &dyn Hardware,
    ) -> Result<Vec<u8>, KeyError> {
        self.check_password(password, hardware)?;
        self.contents.presence_key = presence_key.map(parse_presence_key).transpose()?;
        self.seal()
    }

    /// Counted password check, then this slot's own entropy as packed word indices.
    pub fn reveal_seed(
        &self,
        password: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<Zeroizing<Vec<u8>>, KeyError> {
        self.check_password(password, hardware)?;
        Ok(self.entropy()?.word_indices())
    }

    pub fn imported_keys(&self) -> Result<Vec<ImportedKey>, KeyError> {
        let mut keys = Vec::new();
        for (position, key) in self.contents.imported.iter().enumerate() {
            if let Some(key) = key {
                keys.push(ImportedKey {
                    slot: u8::try_from(position).map_err(|_| KeyError::Internal)?,
                    address: signing::address_of(key)?.to_checksum(None),
                });
            }
        }
        Ok(keys)
    }

    /// A 32-byte secp256k1 scalar; at most eight per slot. Refused with `OwnKey` when it is
    /// one of this slot's wallet accounts 0 to 63 or guardian keys: an imported copy would
    /// reach the generic signing path, which never signs with a guardian key.
    pub fn import_key(&mut self, private_key: &[u8]) -> Result<KeyImported, KeyError> {
        let key: [u8; 32] = private_key.try_into().map_err(|_| KeyError::InvalidKey)?;
        self.insert_key(Zeroizing::new(key))
    }

    /// Imports only the key at `m/44'/60'/0'/0/0` of another recovery phrase.
    pub fn import_key_from_seed(&mut self, seed: &Entropy) -> Result<KeyImported, KeyError> {
        let key = seed.wallet().private_key(0).map_err(derivation_error)?;
        self.insert_key(key)
    }

    fn insert_key(&mut self, key: SecretKey) -> Result<KeyImported, KeyError> {
        let address = signing::address_of(&key).map_err(|_| KeyError::InvalidKey)?;
        if self.holds_key(&key)? {
            return Err(KeyError::OwnKey);
        }
        let duplicate = self
            .contents
            .imported
            .iter()
            .flatten()
            .fold(false, |found, existing| {
                found | bool::from(existing.as_slice().ct_eq(key.as_slice()))
            });
        if duplicate {
            return Err(KeyError::DuplicateKey);
        }
        let position = self
            .contents
            .imported
            .iter()
            .position(Option::is_none)
            .ok_or(KeyError::ImportSlotsFull)?;
        if let Some(entry) = self.contents.imported.get_mut(position) {
            *entry = Some(key);
        }
        Ok(KeyImported {
            key: ImportedKey {
                slot: u8::try_from(position).map_err(|_| KeyError::Internal)?,
                address: address.to_checksum(None),
            },
            slot_blob: self.seal()?,
        })
    }

    /// Counted password check first, because the key may exist nowhere else.
    pub fn remove_imported_key(
        &mut self,
        slot: u8,
        password: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<Vec<u8>, KeyError> {
        self.check_password(password, hardware)?;
        let entry = self
            .contents
            .imported
            .get_mut(usize::from(slot))
            .ok_or(KeyError::IndexOutOfRange)?;
        if entry.take().is_none() {
            return Err(KeyError::IndexOutOfRange);
        }
        self.seal()
    }
}

/// Contents of a fresh slot for `entropy`, with random persona data key and no imports.
pub(crate) fn new_contents(
    entropy: &[u8],
    presence_key: Option<[u8; 65]>,
    account_zero: AccountZero,
    guardian: GuardianEntropy,
) -> Result<SlotContents, KeyError> {
    let mut persona_key = Zeroizing::new([0u8; 32]);
    fill_random(&mut *persona_key)?;
    Ok(SlotContents {
        entropy: Zeroizing::new(entropy.to_vec()),
        persona_key,
        presence_key,
        imported: Default::default(),
        backup: None,
        account_zero,
        guardian: Some(guardian),
        no_discovery: false,
    })
}
