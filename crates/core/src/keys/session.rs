use p256::PublicKey;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use super::kdf::{self, KdfParams, Kek};
use super::slot::{self, BackupLink, SecretKey, SlotContents, SlotMode};
use super::store::{self, EMPTY_DOCUMENT};
use super::{Hardware, KeyError, SlotId, fill_random, validate_pin};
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

/// How a signature is confirmed: the presence key's DER signature, or the PIN re-derived.
pub enum Confirmation {
    Presence { signature: Vec<u8> },
    Pin { pin: zeroize::Zeroizing<Vec<u8>> },
}

/// A slot's decrypted contents with the key that seals them. Dropping it zeroizes everything.
///
/// Every function that takes a PIN is a counted attempt: the native module persists the
/// attempt counter before calling it.
pub struct Session {
    pub(crate) slot: SlotId,
    pub(crate) contents: SlotContents,
    pub(crate) kek: Kek,
    pub(crate) salt: [u8; 16],
    pub(crate) params: KdfParams,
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
    pub(crate) fn new(
        slot: SlotId,
        contents: SlotContents,
        kek: Kek,
        salt: [u8; 16],
        params: KdfParams,
    ) -> Self {
        Self {
            slot,
            contents,
            kek,
            salt,
            params,
        }
    }

    pub fn slot(&self) -> SlotId {
        self.slot
    }

    /// Fixed when the install was provisioned; the decoy always has its real persona's mode.
    pub fn mode(&self) -> SlotMode {
        self.contents.mode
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

    /// The PIN check behind every operation that must be re-authorised: the key derived from
    /// the PIN must equal the one that opened this slot.
    pub(crate) fn check_pin(&self, pin: &[u8], hardware: &dyn Hardware) -> Result<(), KeyError> {
        let derived = kdf::derive_kek(pin, &self.salt, &self.params, self.slot, hardware)?;
        if derived.matches(&self.kek) {
            Ok(())
        } else {
            Err(KeyError::WrongPin)
        }
    }

    /// Re-seals this slot under a key derived from `new_pin` with a fresh salt. Refused with
    /// `PinsEqual` if `new_pin` also opens `other_slot`; that check always runs, so the call
    /// costs the same either way.
    pub fn change_pin(
        &mut self,
        new_pin: &[u8],
        other_slot: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<Vec<u8>, KeyError> {
        validate_pin(new_pin)?;
        let other_id = self.slot.other();
        let other = slot::parse_header(other_slot).map_err(|_| KeyError::Corrupted)?;
        let mut new_salt = [0u8; 16];
        fill_random(&mut new_salt)?;
        let (against_other, for_self) = kdf::argon2id_both(
            (new_pin, &other.salt, other.params),
            (new_pin, &new_salt, self.params),
        );
        let against_other = against_other?;
        let for_self = for_self?;
        let other_kek = kdf::finish_kek(&against_other, &other.salt, other_id, hardware)?;
        let new_kek = kdf::finish_kek(&for_self, &new_salt, self.slot, hardware)?;
        let equals_other = other.open(&other_kek, other_id).is_some();
        if equals_other {
            return Err(KeyError::PinsEqual);
        }
        self.kek = new_kek;
        self.salt = new_salt;
        self.seal()
    }

    /// Slot A only: seals the decoy persona under `duress_pin` and returns it with a fresh,
    /// empty persona store.
    pub fn seal_decoy(
        &self,
        duress_pin: &[u8],
        presence_key_b: Option<&[u8]>,
        hardware: &dyn Hardware,
    ) -> Result<SealedPersona, KeyError> {
        if self.slot != SlotId::A {
            return Err(KeyError::NotAvailable);
        }
        validate_pin(duress_pin)?;
        let presence_key = presence_key_b.map(parse_presence_key).transpose()?;
        let mut salt_b = [0u8; 16];
        fill_random(&mut salt_b)?;
        let (against_self, for_decoy) = kdf::argon2id_both(
            (duress_pin, &self.salt, self.params),
            (duress_pin, &salt_b, self.params),
        );
        let against_self = against_self?;
        let for_decoy = for_decoy?;
        let same_as_own = kdf::finish_kek(&against_self, &self.salt, self.slot, hardware)?;
        let kek_b = kdf::finish_kek(&for_decoy, &salt_b, SlotId::B, hardware)?;
        if same_as_own.matches(&self.kek) {
            return Err(KeyError::PinsEqual);
        }
        let decoy = self.entropy()?.decoy().map_err(derivation_error)?;
        let mut contents = new_contents(decoy.as_bytes(), presence_key, self.contents.mode)?;
        // The decoy's backup section is the one this slot does not use, so the two personas
        // can share a file without ever writing the same section.
        let own = self.contents.backup.as_ref().ok_or(KeyError::Internal)?;
        contents.backup = Some(BackupLink {
            key: None,
            salt: [0; 16],
            index: own.index ^ 1,
        });
        let store = store::seal_store(&contents.persona_key, SlotId::B, EMPTY_DOCUMENT)?;
        let slot = slot::seal(&contents, &kek_b, &salt_b, &self.params, SlotId::B)?;
        Ok(SealedPersona { slot, store })
    }

    /// Counted PIN check, then seals a new presence public key into this slot.
    pub fn replace_presence_key(
        &mut self,
        pin: &[u8],
        presence_key: Option<&[u8]>,
        hardware: &dyn Hardware,
    ) -> Result<Vec<u8>, KeyError> {
        self.check_pin(pin, hardware)?;
        self.contents.presence_key = presence_key.map(parse_presence_key).transpose()?;
        self.seal()
    }

    /// Counted PIN check, then this slot's own entropy as packed word indices.
    pub fn reveal_seed(
        &self,
        pin: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<Zeroizing<Vec<u8>>, KeyError> {
        self.check_pin(pin, hardware)?;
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

    /// A 32-byte secp256k1 scalar; at most eight per slot.
    pub fn import_key(&mut self, private_key: &[u8]) -> Result<KeyImported, KeyError> {
        self.require_wallet()?;
        let key: [u8; 32] = private_key.try_into().map_err(|_| KeyError::InvalidKey)?;
        self.insert_key(Zeroizing::new(key))
    }

    /// Imports only the key at `m/44'/60'/0'/0/0` of another recovery phrase.
    pub fn import_key_from_seed(&mut self, seed: &Entropy) -> Result<KeyImported, KeyError> {
        self.require_wallet()?;
        let key = seed.wallet().private_key(0).map_err(derivation_error)?;
        self.insert_key(key)
    }

    /// A guardian holds exactly one key, the one it was provisioned with.
    fn require_wallet(&self) -> Result<(), KeyError> {
        if self.contents.mode == SlotMode::Guardian {
            return Err(KeyError::NotAvailable);
        }
        Ok(())
    }

    fn insert_key(&mut self, key: SecretKey) -> Result<KeyImported, KeyError> {
        let address = signing::address_of(&key).map_err(|_| KeyError::InvalidKey)?;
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

    /// Counted PIN check first, because the key may exist nowhere else.
    pub fn remove_imported_key(
        &mut self,
        slot: u8,
        pin: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<Vec<u8>, KeyError> {
        self.check_pin(pin, hardware)?;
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
    mode: SlotMode,
) -> Result<SlotContents, KeyError> {
    let mut persona_key = Zeroizing::new([0u8; 32]);
    fill_random(&mut *persona_key)?;
    Ok(SlotContents {
        entropy: Zeroizing::new(entropy.to_vec()),
        persona_key,
        presence_key,
        imported: Default::default(),
        backup: None,
        mode,
    })
}
