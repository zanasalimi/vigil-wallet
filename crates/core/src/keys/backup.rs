//! The encrypted backup file: a 15-byte header and two fixed-size sections, 65 663 bytes in
//! all, whatever they hold. See the backup decision for the layout and the reasons.
//!
//! The plaintext of a section is a content version (1), reserved (3), the document length (4)
//! and the document, padded with random bytes to 32 768. The document is a CBOR array of the
//! entropy, eight optional imported keys by slot, and a map of the persona's lists. The secret
//! part is written and read by hand so no key passes through a general-purpose value tree
//! that would leave unzeroized copies behind.
//!
//! The persona store holds the app's JSON document. A backup keeps only its address book, as
//! the JSON text of `persona.contacts` under `address_book`, and a restore writes it back as a
//! document the app reads. The wallet list is passed in by the caller and kept as its own
//! fixed-size bytes under `wallets`. Files written before this kept a CBOR map read from the store; the
//! map is still accepted and anything in it the app cannot read is left behind.

use ciborium::Value;
use hkdf::Hkdf;
use sha2::Sha256;
use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

use super::aead::{self, NONCE_LEN, TAG_LEN};
use super::kdf::{self, BACKUP_FLOOR, KdfParams};
use super::session::{BackupWritten, Session};
use super::slot::{BackupLink, MAX_IMPORTED_KEYS, SecretKey, array_at};
use super::store::EMPTY_DOCUMENT;
use super::{BackupError, Hardware, KeyError, fill_random};
use crate::wallets::WalletList;

pub const BACKUP_FILE_LEN: usize = HEADER_LEN + 2 * SECTION_LEN;

const MAGIC: &[u8; 4] = b"VGBK";
const FORMAT_VERSION: u8 = 0x01;
const KDF_ARGON2ID_V13: u8 = 0x01;
const HEADER_LEN: usize = 15;
const SALT_LEN: usize = 16;
const SECTION_PLAINTEXT_LEN: usize = 32 * 1024;
const SECTION_LEN: usize = SALT_LEN + NONCE_LEN + SECTION_PLAINTEXT_LEN + TAG_LEN;
const CONTENT_VERSION: u8 = 0x01;
const KEY_INFO: &[u8] = b"vigil-backup-v1";
const MAX_PASSPHRASE_BYTES: usize = 1024;
/// The backup's name for the persona's address book.
const ADDRESS_BOOK: &str = "address_book";
const WALLETS: &str = "wallets";
/// The version tag of the app's store document; the app refuses a document without it.
const APP_DOCUMENT_VERSION: u8 = 1;

/// A parsed file: the header (which is part of every section's associated data), its
/// parameters and the two sections.
struct File<'a> {
    header: &'a [u8],
    params: KdfParams,
    sections: [&'a [u8]; 2],
}

fn parse_file(file: &[u8]) -> Option<File<'_>> {
    if file.len() != BACKUP_FILE_LEN
        || file.get(..4)? != MAGIC
        || *file.get(4)? != FORMAT_VERSION
        || *file.get(5)? != KDF_ARGON2ID_V13
    {
        return None;
    }
    let params = KdfParams {
        memory_kib: u32::from_be_bytes(array_at(file, 6)?),
        iterations: u32::from_be_bytes(array_at(file, 10)?),
        parallelism: *file.get(14)?,
    };
    if !params.is_within(&BACKUP_FLOOR) {
        return None;
    }
    let body = file.get(HEADER_LEN..)?;
    let (first, second) = body.split_at(SECTION_LEN);
    Some(File {
        header: file.get(..HEADER_LEN)?,
        params,
        sections: [first, second],
    })
}

fn header_bytes(params: &KdfParams) -> Vec<u8> {
    let mut header = Vec::with_capacity(HEADER_LEN);
    header.extend_from_slice(MAGIC);
    header.push(FORMAT_VERSION);
    header.push(KDF_ARGON2ID_V13);
    header.extend_from_slice(&params.memory_kib.to_be_bytes());
    header.extend_from_slice(&params.iterations.to_be_bytes());
    header.push(params.parallelism);
    header
}

/// The passphrase as NFC-normalised UTF-8, or `None` if it is not UTF-8 or is too long.
fn normalize(passphrase: &[u8]) -> Option<Zeroizing<String>> {
    if passphrase.len() > MAX_PASSPHRASE_BYTES {
        return None;
    }
    let text = std::str::from_utf8(passphrase).ok()?;
    // Composition can lengthen a few code points; reserving up front keeps `push` from
    // reallocating and leaving a copy behind.
    let mut normalized = Zeroizing::new(String::with_capacity(MAX_PASSPHRASE_BYTES * 4));
    normalized.extend(text.nfc());
    Some(normalized)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PassphraseStrength {
    pub score: u8,
    pub acceptable: bool,
}

/// At least 12 characters after NFC and a zxcvbn score of at least 3. Invalid UTF-8 or more
/// than 1 024 bytes scores 0.
pub fn passphrase_strength(passphrase: &[u8]) -> PassphraseStrength {
    let Some(text) = normalize(passphrase) else {
        return PassphraseStrength {
            score: 0,
            acceptable: false,
        };
    };
    let score = u8::from(zxcvbn::zxcvbn(&text, &[]).score());
    PassphraseStrength {
        score,
        acceptable: text.chars().count() >= 12 && score >= 3,
    }
}

fn section_key(argon_output: &[u8; 32]) -> Result<SecretKey, KeyError> {
    let mut key = Zeroizing::new([0u8; 32]);
    Hkdf::<Sha256>::new(None, argon_output)
        .expand(KEY_INFO, &mut *key)
        .map_err(|_| KeyError::Internal)?;
    Ok(key)
}

fn section_aad(header: &[u8], section: &[u8]) -> Option<Vec<u8>> {
    let mut aad = header.to_vec();
    aad.extend_from_slice(section.get(..SALT_LEN + NONCE_LEN)?);
    Some(aad)
}

fn open_section(header: &[u8], section: &[u8], key: &SecretKey) -> Option<Zeroizing<Vec<u8>>> {
    let nonce: [u8; NONCE_LEN] = array_at(section, SALT_LEN)?;
    aead::open(
        key,
        &nonce,
        &section_aad(header, section)?,
        section.get(SALT_LEN + NONCE_LEN..)?,
    )
}

/// Seals `plaintext` into a section with the given salt, key and a fresh nonce.
fn seal_section(
    header: &[u8],
    salt: &[u8; SALT_LEN],
    key: &SecretKey,
    plaintext: &[u8],
) -> Result<Vec<u8>, KeyError> {
    let nonce = aead::random_nonce()?;
    let mut section = Vec::with_capacity(SECTION_LEN);
    section.extend_from_slice(salt);
    section.extend_from_slice(&nonce);
    let aad = section_aad(header, &section).ok_or(KeyError::Internal)?;
    section.extend_from_slice(&aead::seal(key, &nonce, &aad, plaintext)?);
    Ok(section)
}

// ---- document ----------------------------------------------------------------------------

fn encode_document(
    entropy: &[u8],
    imported: &[Option<SecretKey>; MAX_IMPORTED_KEYS],
    lists: &[u8],
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    let mut out = Zeroizing::new(Vec::with_capacity(512 + lists.len()));
    out.push(0x83);
    // Entropy is 16 or 32 bytes: a one-byte length argument in both cases.
    out.extend_from_slice(&[
        0x58,
        u8::try_from(entropy.len()).map_err(|_| KeyError::Internal)?,
    ]);
    out.extend_from_slice(entropy);
    out.push(0x88);
    for key in imported {
        match key {
            Some(key) => {
                out.extend_from_slice(&[0x58, 32]);
                out.extend_from_slice(&**key);
            }
            None => out.push(0xf6),
        }
    }
    out.extend_from_slice(lists);
    Ok(out)
}

struct Document {
    entropy: Zeroizing<Vec<u8>>,
    imported: [Option<SecretKey>; MAX_IMPORTED_KEYS],
    lists: Vec<u8>,
}

fn decode_document(bytes: &[u8]) -> Option<Document> {
    let mut rest = bytes.strip_prefix(&[0x83])?;
    let take = |rest: &mut &[u8], count: usize| -> Option<Vec<u8>> {
        let (head, tail) = rest.split_at_checked(count)?;
        *rest = tail;
        Some(head.to_vec())
    };
    let header = take(&mut rest, 2)?;
    let entropy_len = match header.as_slice() {
        [0x58, len @ (16 | 32)] => usize::from(*len),
        _ => return None,
    };
    let entropy = Zeroizing::new(take(&mut rest, entropy_len)?);
    rest = rest.strip_prefix(&[0x88])?;
    let mut imported: [Option<SecretKey>; MAX_IMPORTED_KEYS] = Default::default();
    for entry in &mut imported {
        if let Some(tail) = rest.strip_prefix(&[0xf6]) {
            rest = tail;
        } else {
            rest = rest.strip_prefix(&[0x58, 32])?;
            let key = Zeroizing::new(take(&mut rest, 32)?);
            *entry = Some(Zeroizing::new(key.as_slice().try_into().ok()?));
        }
    }
    let lists = rest.to_vec();
    // `from_reader` stops after one item, so insist that nothing follows it.
    let mut reader = lists.as_slice();
    let Value::Map(_) = ciborium::from_reader::<Value, _>(&mut reader).ok()? else {
        return None;
    };
    if !reader.is_empty() {
        return None;
    }
    Some(Document {
        entropy,
        imported,
        lists,
    })
}

/// The part of a persona store that a backup keeps: the address book, if it has entries, and
/// the wallet list. A store the app never wrote is the core's empty map and keeps no address
/// book.
fn extract_lists(store_document: &[u8], wallets: &[u8]) -> Result<Vec<u8>, KeyError> {
    if WalletList::decode(wallets).is_err() {
        return Err(KeyError::Corrupted);
    }
    let mut kept = vec![(
        Value::Text(WALLETS.to_owned()),
        Value::Bytes(wallets.to_vec()),
    )];
    if store_document != EMPTY_DOCUMENT {
        let document: serde_json::Value =
            serde_json::from_slice(store_document).map_err(|_| KeyError::Corrupted)?;
        let root = document.as_object().ok_or(KeyError::Corrupted)?;
        let contacts = match root.get("persona") {
            None => None,
            Some(persona) => persona
                .as_object()
                .ok_or(KeyError::Corrupted)?
                .get("contacts"),
        };
        match contacts {
            None => {}
            Some(serde_json::Value::Array(entries)) if entries.is_empty() => {}
            Some(contacts @ serde_json::Value::Array(_)) => kept.push((
                Value::Text(ADDRESS_BOOK.to_owned()),
                Value::Text(serde_json::to_string(contacts).map_err(|_| KeyError::Internal)?),
            )),
            Some(_) => return Err(KeyError::Corrupted),
        }
    }
    let mut out = Vec::new();
    ciborium::into_writer(&Value::Map(kept), &mut out).map_err(|_| KeyError::Internal)?;
    Ok(out)
}

fn wallet_list_in(lists: &[u8]) -> Option<Vec<u8>> {
    let Ok(Value::Map(entries)) = ciborium::from_reader::<Value, _>(lists) else {
        return None;
    };
    entries
        .into_iter()
        .find_map(|(key, value)| match (key, value) {
            (Value::Text(name), Value::Bytes(list)) if name == WALLETS => Some(list),
            _ => None,
        })
}

/// The store document a restore starts from: the app's document holding the backed-up address
/// book, or the core's empty map when there is none. The address book is not worth refusing
/// the keys over, so one the app could not read (only a file from before the JSON store can
/// hold one) is left out rather than failing the restore.
fn restored_store_document(lists: &[u8]) -> Result<Vec<u8>, KeyError> {
    let Ok(Value::Map(entries)) = ciborium::from_reader::<Value, _>(lists) else {
        return Err(KeyError::Corrupted);
    };
    let contacts = entries.iter().find_map(|(key, value)| match (key, value) {
        (Value::Text(name), Value::Text(json)) if name == ADDRESS_BOOK => {
            match serde_json::from_str::<serde_json::Value>(json) {
                Ok(array @ serde_json::Value::Array(_)) => Some(array),
                _ => None,
            }
        }
        _ => None,
    });
    match contacts {
        Some(contacts) => serde_json::to_vec(&serde_json::json!({
            "v": APP_DOCUMENT_VERSION,
            "persona": { "contacts": contacts },
        }))
        .map_err(|_| KeyError::Internal),
        None => Ok(EMPTY_DOCUMENT.to_vec()),
    }
}

fn section_plaintext(document: &[u8]) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    if document.len() > SECTION_PLAINTEXT_LEN - 8 {
        return Err(KeyError::BackupTooLarge);
    }
    let mut out = Zeroizing::new(vec![0u8; SECTION_PLAINTEXT_LEN]);
    fill_random(&mut out)?;
    let length = u32::try_from(document.len()).map_err(|_| KeyError::BackupTooLarge)?;
    let (head, body) = out.split_at_mut(8);
    let (version, length_field) = head.split_at_mut(4);
    version.copy_from_slice(&[CONTENT_VERSION, 0, 0, 0]);
    length_field.copy_from_slice(&length.to_be_bytes());
    body.get_mut(..document.len())
        .ok_or(KeyError::BackupTooLarge)?
        .copy_from_slice(document);
    Ok(out)
}

fn section_document(plaintext: &[u8]) -> Option<Document> {
    if plaintext.len() != SECTION_PLAINTEXT_LEN || *plaintext.first()? != CONTENT_VERSION {
        return None;
    }
    let length = usize::try_from(u32::from_be_bytes(array_at(plaintext, 4)?)).ok()?;
    decode_document(plaintext.get(8..8usize.checked_add(length)?)?)
}

// ---- opening -----------------------------------------------------------------------------

/// One decrypted backup section. Zeroized on drop.
pub struct OpenedBackup {
    pub(crate) entropy: Zeroizing<Vec<u8>>,
    imported: [Option<SecretKey>; MAX_IMPORTED_KEYS],
    lists: Vec<u8>,
    key: SecretKey,
    salt: [u8; SALT_LEN],
    index: u8,
}

impl OpenedBackup {
    pub(crate) fn imported_keys(&self) -> [Option<SecretKey>; MAX_IMPORTED_KEYS] {
        let mut copy: [Option<SecretKey>; MAX_IMPORTED_KEYS] = Default::default();
        for (target, source) in copy.iter_mut().zip(&self.imported) {
            *target = source.as_ref().map(|key| Zeroizing::new(**key));
        }
        copy
    }

    /// The wallet list the section was written with; `None` for a file from before lists were
    /// kept, which restores to the default list.
    #[must_use]
    pub fn wallet_list(&self) -> Option<Vec<u8>> {
        wallet_list_in(&self.lists)
    }

    /// The persona store document a restore seals for this section's persona.
    pub(crate) fn store_document(&self) -> Result<Vec<u8>, KeyError> {
        restored_store_document(&self.lists)
    }

    pub(crate) fn link(&self) -> BackupLink {
        BackupLink {
            key: Some(Zeroizing::new(*self.key)),
            salt: self.salt,
            index: self.index,
        }
    }
}

/// Runs both section key derivations to completion whatever the passphrase, then tries both.
pub fn open_backup(file: &[u8], passphrase: &[u8]) -> Result<OpenedBackup, BackupError> {
    let passphrase = normalize(passphrase).ok_or(BackupError::Unreadable)?;
    let file = parse_file(file).ok_or(BackupError::Unreadable)?;
    let salt = |index: usize| {
        file.sections
            .get(index)
            .and_then(|section| section.get(..SALT_LEN))
            .ok_or(BackupError::Unreadable)
    };
    let (first, second) = kdf::argon2id_both(
        (passphrase.as_bytes(), salt(0)?, file.params),
        (passphrase.as_bytes(), salt(1)?, file.params),
    );
    let derived = [first, second].map(|result| {
        result.map_err(|error| match error {
            KeyError::InsufficientMemory => BackupError::InsufficientMemory,
            _ => BackupError::Internal,
        })
    });
    let mut opened = None;
    for (index, (argon, section)) in derived.into_iter().zip(file.sections).enumerate() {
        let argon = argon?;
        let key = section_key(&argon).map_err(|_| BackupError::Internal)?;
        let document = open_section(file.header, section, &key)
            .and_then(|plaintext| section_document(&plaintext));
        if let (Some(document), None) = (document, &opened) {
            let salt: [u8; SALT_LEN] = array_at(section, 0).ok_or(BackupError::Unreadable)?;
            opened = Some(OpenedBackup {
                entropy: document.entropy,
                imported: document.imported,
                lists: document.lists,
                key,
                salt,
                index: u8::try_from(index).map_err(|_| BackupError::Internal)?,
            });
        }
    }
    opened.ok_or(BackupError::Unreadable)
}

// ---- writing -----------------------------------------------------------------------------

/// `sections` with the one at `index` replaced by `mine`.
fn with_section<'a>(sections: [&'a [u8]; 2], index: u8, mine: &'a [u8]) -> [&'a [u8]; 2] {
    let [first, second] = sections;
    if index == 0 {
        [mine, second]
    } else {
        [first, mine]
    }
}

fn assemble(header: &[u8], sections: [&[u8]; 2]) -> Vec<u8> {
    let mut file = Vec::with_capacity(BACKUP_FILE_LEN);
    file.extend_from_slice(header);
    for section in sections {
        file.extend_from_slice(section);
    }
    file
}

impl Session {
    fn backup_plaintext(
        &self,
        store: &[u8],
        wallets: &[u8],
    ) -> Result<Zeroizing<Vec<u8>>, KeyError> {
        let lists = extract_lists(&self.store_open(store)?, wallets)?;
        let document = encode_document(&self.contents.entropy, &self.contents.imported, &lists)?;
        section_plaintext(&document)
    }

    /// Seals this slot's backup section from the slot and its sealed persona store. `file`
    /// `None` creates a new file that replaces any existing one; `Some` writes this slot's
    /// section of it, claiming the section the slot was given when it was created
    /// (`NotAvailable` if it was given none), and keeps the file's KDF parameters. The
    /// passphrase is always tried as this slot's password (a counted attempt) and, with a file,
    /// against the other section; either opening makes it `PassphraseInUse`. A `wallets` list
    /// that does not decode is `Corrupted` before the password is tried.
    pub fn backup_seal(
        &mut self,
        passphrase: &[u8],
        params: &KdfParams,
        file: Option<&[u8]>,
        store: &[u8],
        wallets: &[u8],
        hardware: &dyn Hardware,
    ) -> Result<BackupWritten, KeyError> {
        if !passphrase_strength(passphrase).acceptable {
            return Err(KeyError::WeakPassphrase);
        }
        let passphrase = normalize(passphrase).ok_or(KeyError::WeakPassphrase)?;
        let assigned = self.contents.backup.as_ref().map(|link| link.index);
        // A slot that already wrote a section knows a file exists. Starting a new one would
        // overwrite the other persona's section with random bytes, so the caller must pass the
        // file it has.
        if file.is_none()
            && self
                .contents
                .backup
                .as_ref()
                .is_some_and(|l| l.key.is_some())
        {
            return Err(KeyError::NotAvailable);
        }
        let existing = file
            .map(|bytes| parse_file(bytes).ok_or(KeyError::Corrupted))
            .transpose()?;
        let (header, params, index, other) = match &existing {
            Some(file) => {
                let index = assigned.ok_or(KeyError::NotAvailable)?;
                let other = file
                    .sections
                    .get(usize::from(index ^ 1))
                    .copied()
                    .ok_or(KeyError::Corrupted)?;
                (file.header.to_vec(), file.params, index, Some(other))
            }
            None => {
                if !params.is_within(&BACKUP_FLOOR) {
                    return Err(KeyError::InvalidParams);
                }
                let index = match assigned {
                    Some(index) => index,
                    // Only a slot that was never given a section picks one here.
                    None => {
                        let mut coin = [0u8; 1];
                        fill_random(&mut coin)?;
                        coin[0] & 1
                    }
                };
                (header_bytes(params), *params, index, None)
            }
        };
        let plaintext = self.backup_plaintext(store, wallets)?;

        let mut salt = [0u8; SALT_LEN];
        fill_random(&mut salt)?;
        let as_password = (passphrase.as_bytes(), self.salt.as_slice(), self.params);
        let other_salt = other.and_then(|section| section.get(..SALT_LEN));
        let (password_run, other_run) = match other_salt {
            Some(other_salt) => {
                let (first, second) =
                    kdf::argon2id_both(as_password, (passphrase.as_bytes(), other_salt, params));
                (first, Some(second))
            }
            None => (
                kdf::argon2id(as_password.0, as_password.1, &as_password.2),
                None,
            ),
        };
        let password_run = password_run?;
        let password_kek = kdf::finish_kek(&password_run, &self.salt, self.slot, hardware)?;
        let in_use_as_password = password_kek.matches(&self.kek);
        let in_use_as_section = match (other, other_run) {
            (Some(section), Some(run)) => {
                let run = run?;
                open_section(&header, section, &section_key(&run)?).is_some()
            }
            _ => false,
        };
        if in_use_as_password || in_use_as_section {
            return Err(KeyError::PassphraseInUse);
        }

        let argon = kdf::argon2id(passphrase.as_bytes(), &salt, &params)?;
        let key = section_key(&argon)?;
        let mine = seal_section(&header, &salt, &key, &plaintext)?;
        let file = match existing {
            Some(existing) => assemble(&header, with_section(existing.sections, index, &mine)),
            None => {
                let mut random = vec![0u8; SECTION_LEN];
                fill_random(&mut random)?;
                let sections = if index == 0 {
                    [mine.as_slice(), random.as_slice()]
                } else {
                    [random.as_slice(), mine.as_slice()]
                };
                assemble(&header, sections)
            }
        };
        self.contents.backup = Some(BackupLink {
            key: Some(key),
            salt,
            index,
        });
        Ok(BackupWritten {
            file,
            slot_blob: self.seal()?,
        })
    }

    /// Rewrites this slot's section with its stored key after imports or list changes.
    pub fn backup_update(
        &self,
        file: &[u8],
        store: &[u8],
        wallets: &[u8],
    ) -> Result<Vec<u8>, KeyError> {
        let link = self
            .contents
            .backup
            .as_ref()
            .ok_or(KeyError::NotAvailable)?;
        let key = link.key.as_ref().ok_or(KeyError::NotAvailable)?;
        let file = parse_file(file).ok_or(KeyError::Corrupted)?;
        let current = file
            .sections
            .get(usize::from(link.index))
            .ok_or(KeyError::Corrupted)?;
        // Another writer may have replaced our section, for instance a new file created
        // while this persona was not unlocked. Rewriting it would then destroy that file's
        // owner's data and leave a section nobody can open, so nothing is written.
        if open_section(file.header, current, key).is_none() {
            return Err(KeyError::Corrupted);
        }
        let plaintext = self.backup_plaintext(store, wallets)?;
        let mine = seal_section(file.header, &link.salt, key, &plaintext)?;
        Ok(assemble(
            file.header,
            with_section(file.sections, link.index, &mine),
        ))
    }
}

#[cfg(test)]
mod tests {
    use alloy_primitives::hex;

    use super::*;

    fn cbor(value: &Value) -> Vec<u8> {
        let mut out = Vec::new();
        ciborium::into_writer(value, &mut out).unwrap();
        out
    }

    fn text(value: &str) -> Value {
        Value::Text(value.to_owned())
    }

    #[test]
    fn the_file_is_65_663_bytes() {
        assert_eq!(SECTION_LEN, 32_824);
        assert_eq!(BACKUP_FILE_LEN, 65_663);
    }

    #[test]
    fn section_key_known_answer() {
        // Argon2id(128 MiB, 4 passes) and HKDF-SHA256 run in Node's crypto for the expected key.
        let params = KdfParams {
            memory_kib: 131_072,
            iterations: 4,
            parallelism: 1,
        };
        let argon = kdf::argon2id(b"correct horse battery staple", &[7; 16], &params).unwrap();
        assert_eq!(
            *section_key(&argon).unwrap(),
            hex!("167382419dac1f00d0d888297b81ee73522adbcb6dfde4a83c102f220b78ff44")
        );
    }

    #[test]
    fn header_layout() {
        let header = header_bytes(&KdfParams {
            memory_kib: 131_072,
            iterations: 4,
            parallelism: 1,
        });
        assert_eq!(header, hex!("5647424b0101000200000000000401"));
        assert_eq!(header.len(), HEADER_LEN);
    }

    fn file_with(params: &KdfParams, version: u8, kdf_id: u8) -> Vec<u8> {
        let mut file = header_bytes(params);
        file[4] = version;
        file[5] = kdf_id;
        file.resize(BACKUP_FILE_LEN, 0);
        file
    }

    #[test]
    fn files_with_other_sizes_versions_or_parameters_do_not_parse() {
        let ok = KdfParams {
            memory_kib: 131_072,
            iterations: 4,
            parallelism: 1,
        };
        assert!(parse_file(&file_with(&ok, 1, 1)).is_some());
        assert!(parse_file(&file_with(&ok, 2, 1)).is_none());
        assert!(parse_file(&file_with(&ok, 1, 2)).is_none());
        assert!(parse_file(&file_with(&ok, 1, 1)[1..]).is_none());
        let mut long = file_with(&ok, 1, 1);
        long.push(0);
        assert!(parse_file(&long).is_none());
        for weaker in [
            KdfParams {
                memory_kib: 131_071,
                ..ok
            },
            KdfParams {
                iterations: 3,
                ..ok
            },
            KdfParams {
                parallelism: 0,
                ..ok
            },
            KdfParams {
                memory_kib: 1_048_577,
                ..ok
            },
            KdfParams {
                iterations: 11,
                ..ok
            },
            KdfParams {
                parallelism: 5,
                ..ok
            },
        ] {
            assert!(
                parse_file(&file_with(&weaker, 1, 1)).is_none(),
                "{weaker:?}"
            );
        }
        let mut wrong_magic = file_with(&ok, 1, 1);
        wrong_magic[0] = b'X';
        assert!(parse_file(&wrong_magic).is_none());
    }

    #[test]
    fn documents_round_trip_for_both_entropy_sizes() {
        let lists = cbor(&Value::Map(vec![(text("accounts"), Value::Array(vec![]))]));
        for entropy in [vec![1u8; 16], vec![2u8; 32]] {
            let mut imported: [Option<SecretKey>; MAX_IMPORTED_KEYS] = Default::default();
            imported[0] = Some(Zeroizing::new([3; 32]));
            imported[7] = Some(Zeroizing::new([4; 32]));
            let encoded = encode_document(&entropy, &imported, &lists).unwrap();
            let decoded = decode_document(&encoded).unwrap();
            assert_eq!(decoded.entropy.as_slice(), entropy.as_slice());
            assert_eq!(decoded.imported[0].as_deref(), Some(&[3; 32]));
            assert_eq!(decoded.imported[7].as_deref(), Some(&[4; 32]));
            assert_eq!(decoded.imported.iter().flatten().count(), 2);
            assert_eq!(decoded.lists, lists);
        }
    }

    #[test]
    fn malformed_documents_do_not_decode() {
        let lists = cbor(&Value::Map(vec![]));
        let good = encode_document(&[1; 16], &Default::default(), &lists).unwrap();
        assert!(decode_document(&good).is_some());
        assert!(decode_document(&[]).is_none());
        assert!(decode_document(&good[..good.len() - 1]).is_none());
        let mut wrong_entropy_size = good.to_vec();
        wrong_entropy_size[2] = 24;
        assert!(decode_document(&wrong_entropy_size).is_none());
        // Lists that are not a map.
        let not_a_map =
            encode_document(&[1; 16], &Default::default(), &cbor(&Value::Array(vec![]))).unwrap();
        assert!(decode_document(&not_a_map).is_none());
        let mut trailing_garbage = good.to_vec();
        trailing_garbage.push(0xff);
        assert!(decode_document(&trailing_garbage).is_none());
    }

    const CONTACTS: &str =
        r#"[{"name":"Rent","address":"0x1111111111111111111111111111111111111111"}]"#;

    /// A valid wallet list: Main at account 0.
    fn wallets() -> Vec<u8> {
        let mut out = vec![0u8; crate::wallets::LIST_LEN];
        out[..5].copy_from_slice(b"VGWL\x01");
        out[6] = 1;
        out[8..12].copy_from_slice(&1u32.to_be_bytes());
        out[12] = 1;
        out[16] = 1;
        out[22..42].copy_from_slice(&[0x11; 20]);
        out[42] = 4;
        out[43..47].copy_from_slice(b"Main");
        out
    }

    fn kept_names(lists: &[u8]) -> Vec<String> {
        let Value::Map(kept) = ciborium::from_reader::<Value, _>(lists).unwrap() else {
            panic!("not a map");
        };
        kept.iter()
            .map(|(key, _)| key.as_text().unwrap().to_owned())
            .collect()
    }

    #[test]
    fn only_the_address_book_of_the_store_reaches_the_backup() {
        let store = format!(
            r#"{{"v":1,"persona":{{"contacts":{CONTACTS},"walletConnect":{{"k":"secret"}}}},"settings":{{}},"native":{{"book":""}}}}"#
        );
        let lists = extract_lists(store.as_bytes(), &wallets()).unwrap();
        assert_eq!(kept_names(&lists), ["wallets", "address_book"]);
        assert_eq!(wallet_list_in(&lists), Some(wallets()));
        let restored: serde_json::Value =
            serde_json::from_slice(&restored_store_document(&lists).unwrap()).unwrap();
        let contacts: serde_json::Value = serde_json::from_str(CONTACTS).unwrap();
        assert_eq!(
            restored,
            serde_json::json!({ "v": 1, "persona": { "contacts": contacts } })
        );
    }

    #[test]
    fn a_store_without_an_address_book_keeps_nothing() {
        for store in [
            &b"\xa0"[..],
            br#"{"v":1}"#,
            br#"{"v":1,"persona":{}}"#,
            br#"{"v":1,"persona":{"contacts":[]}}"#,
        ] {
            let lists = extract_lists(store, &wallets()).unwrap();
            assert_eq!(
                kept_names(&lists),
                ["wallets"],
                "{}",
                String::from_utf8_lossy(store)
            );
            assert_eq!(restored_store_document(&lists).unwrap(), EMPTY_DOCUMENT);
        }
    }

    #[test]
    fn a_store_that_is_not_the_apps_document_cannot_be_backed_up() {
        for store in [
            &b""[..],
            &[0xff],
            &cbor(&Value::Map(vec![(
                text("watch_only"),
                Value::Array(vec![]),
            )])),
            b"[]",
            br#"{"persona":[]}"#,
            br#"{"persona":{"contacts":{}}}"#,
            br#"{"v":1"#,
        ] {
            assert_eq!(
                extract_lists(store, &wallets()),
                Err(KeyError::Corrupted),
                "{}",
                String::from_utf8_lossy(store)
            );
        }
    }

    #[test]
    fn only_a_wallet_list_that_decodes_is_kept() {
        let mut broken = wallets();
        broken[12] = 2;
        for list in [&broken[..], &[], &wallets()[1..]] {
            assert_eq!(extract_lists(b"\xa0", list), Err(KeyError::Corrupted));
        }
    }

    #[test]
    fn files_from_before_the_json_store_still_restore() {
        // Lists as the CBOR-reading version kept them: none of it is a document the app reads.
        let legacy = cbor(&Value::Map(vec![
            (text("watch_only"), Value::Array(vec![text("0xabc")])),
            (text("address_book"), Value::Bytes(vec![7; 8])),
            (text("accounts"), Value::Array(vec![])),
        ]));
        let document = encode_document(&[1; 16], &Default::default(), &legacy).unwrap();
        let decoded = decode_document(&document).unwrap();
        assert_eq!(wallet_list_in(&decoded.lists), None);
        assert_eq!(
            restored_store_document(&decoded.lists).unwrap(),
            EMPTY_DOCUMENT
        );
        let other_key = cbor(&Value::Map(vec![(text("watch_only"), text("[]"))]));
        assert_eq!(restored_store_document(&other_key).unwrap(), EMPTY_DOCUMENT);
        let unreadable_book = cbor(&Value::Map(vec![(text("address_book"), text("{"))]));
        assert_eq!(
            restored_store_document(&unreadable_book).unwrap(),
            EMPTY_DOCUMENT
        );
        assert_eq!(restored_store_document(&[0xff]), Err(KeyError::Corrupted));
    }

    #[test]
    fn section_plaintext_is_fixed_size_and_bounded() {
        for len in [0usize, 1, 1000, SECTION_PLAINTEXT_LEN - 8] {
            let plaintext = section_plaintext(&vec![0xa0; len]).unwrap();
            assert_eq!(plaintext.len(), SECTION_PLAINTEXT_LEN);
            assert_eq!(plaintext[0], 1);
            assert_eq!(&plaintext[1..4], &[0, 0, 0]);
            assert_eq!(
                usize::try_from(u32::from_be_bytes(plaintext[4..8].try_into().unwrap())).unwrap(),
                len
            );
        }
        assert_eq!(
            section_plaintext(&vec![0; SECTION_PLAINTEXT_LEN - 7]),
            Err(KeyError::BackupTooLarge)
        );
    }

    #[test]
    fn sections_are_bound_to_the_header_salt_and_key() {
        let header = header_bytes(&BACKUP_FLOOR);
        let key = Zeroizing::new([1u8; 32]);
        let plaintext = section_plaintext(&[0xa0]).unwrap();
        let section = seal_section(&header, &[2; 16], &key, &plaintext).unwrap();
        assert_eq!(section.len(), SECTION_LEN);
        assert!(open_section(&header, &section, &key).is_some());
        assert!(open_section(&header, &section, &Zeroizing::new([2u8; 32])).is_none());
        let mut other_header = header.clone();
        other_header[10] ^= 1;
        assert!(open_section(&other_header, &section, &key).is_none());
        for position in [0, 15, 16, 39, 40, SECTION_LEN - 1] {
            let mut tampered = section.clone();
            tampered[position] ^= 1;
            assert!(
                open_section(&header, &tampered, &key).is_none(),
                "byte {position}"
            );
        }
    }

    #[test]
    fn passphrases_are_normalised_to_nfc() {
        let composed = normalize("caf\u{e9}".as_bytes()).unwrap();
        let decomposed = normalize("cafe\u{301}".as_bytes()).unwrap();
        assert_eq!(composed.as_str(), decomposed.as_str());
        assert!(normalize(&[0xff, 0xfe]).is_none());
        assert!(normalize(&[b'a'; 1025]).is_none());
        assert!(normalize(&[b'a'; 1024]).is_some());
    }

    #[test]
    fn strength_needs_twelve_characters_and_a_score_of_three() {
        let strong = passphrase_strength(b"k9#Lm2$vQx7!pR4z");
        assert!(strong.acceptable && strong.score >= 3);
        for weak in [&b"password1234"[..], b"abc", b"qwertyuiop12", b""] {
            let strength = passphrase_strength(weak);
            assert!(!strength.acceptable, "{weak:?}");
            assert!(strength.score < 3 || weak.len() < 12);
        }
        // Eleven characters of high entropy still fail on length.
        let short = passphrase_strength(b"k9#Lm2$vQx7");
        assert!(!short.acceptable);
        assert_eq!(
            passphrase_strength(&[0xff; 20]),
            PassphraseStrength {
                score: 0,
                acceptable: false
            }
        );
        assert_eq!(
            passphrase_strength(&[b'a'; 1025]),
            PassphraseStrength {
                score: 0,
                acceptable: false
            }
        );
    }

    // The two personas share one file because their slots hold different indexes.
    mod other_section {
        use super::*;
        use crate::keys::kdf::{DEVICE_FLOOR, Kek};
        use crate::keys::session::new_contents;
        use crate::keys::store::{EMPTY_DOCUMENT, seal_store};
        use crate::keys::{HardwareError, HardwareKind, SlotId};

        struct Hmac;

        impl Hardware for Hmac {
            fn kind(&self) -> HardwareKind {
                HardwareKind::Hmac
            }

            fn derive(&self, _: SlotId, input: &[u8]) -> Result<Zeroizing<Vec<u8>>, HardwareError> {
                Ok(Zeroizing::new(input.to_vec()))
            }
        }

        const REAL: &[u8] = b"k9#Lm2$vQx7!pR4z";
        const DURESS: &[u8] = b"Tq5&zW1^nB8*cD3y";

        fn session(slot: SlotId, index: u8) -> (Session, Vec<u8>) {
            let mut contents = new_contents(
                &[slot.letter(); 16],
                None,
                crate::keys::AccountZero::Normal,
                crate::keys::GuardianEntropy::generate().unwrap(),
            )
            .unwrap();
            contents.backup = Some(BackupLink {
                key: None,
                salt: [0; 16],
                index,
            });
            let store = seal_store(&contents.persona_key, slot, EMPTY_DOCUMENT).unwrap();
            let session = Session::new(
                slot,
                contents,
                Kek::from_bytes([1; 32]),
                [4; 16],
                DEVICE_FLOOR,
                false,
            )
            .unwrap();
            (session, store)
        }

        /// The decoy's file, and the real slot, whose section is the one the decoy's is not.
        fn files() -> (Vec<u8>, Session, Vec<u8>) {
            let (mut decoy, decoy_store) = session(SlotId::B, 1);
            let decoy_file = decoy
                .backup_seal(
                    DURESS,
                    &BACKUP_FLOOR,
                    None,
                    &decoy_store,
                    &super::wallets(),
                    &Hmac,
                )
                .unwrap()
                .file;
            let (real, real_store) = session(SlotId::A, 0);
            (decoy_file, real, real_store)
        }

        #[test]
        fn a_passphrase_that_opens_the_other_section_is_refused() {
            let (decoy_file, mut real, store) = files();
            assert_eq!(
                real.backup_seal(
                    DURESS,
                    &BACKUP_FLOOR,
                    Some(&decoy_file),
                    &store,
                    &super::wallets(),
                    &Hmac
                )
                .err(),
                Some(KeyError::PassphraseInUse)
            );
        }

        #[test]
        fn a_passphrase_that_opens_nothing_is_accepted_and_replaces_only_this_section() {
            let (decoy_file, mut real, store) = files();
            let written = real
                .backup_seal(
                    REAL,
                    &BACKUP_FLOOR,
                    Some(&decoy_file),
                    &store,
                    &super::wallets(),
                    &Hmac,
                )
                .unwrap();
            let before = parse_file(&decoy_file).unwrap();
            let after = parse_file(&written.file).unwrap();
            assert_eq!(
                before.sections[1], after.sections[1],
                "the decoy section is untouched"
            );
            assert_ne!(before.sections[0], after.sections[0]);
            assert!(open_backup(&written.file, REAL).is_ok());
            assert!(open_backup(&written.file, DURESS).is_ok());
        }

        #[test]
        fn a_slot_given_no_section_cannot_claim_one_in_an_existing_file() {
            let (decoy_file, _, store) = files();
            let (mut bare, _) = session(SlotId::A, 0);
            bare.contents.backup = None;
            assert_eq!(
                bare.backup_seal(
                    REAL,
                    &BACKUP_FLOOR,
                    Some(&decoy_file),
                    &store,
                    &super::wallets(),
                    &Hmac
                )
                .err(),
                Some(KeyError::NotAvailable)
            );
        }
    }
}
