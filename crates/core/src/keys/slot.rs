//! The inner slot blob and the 512-byte plaintext sealed inside it.
//!
//! Blob, 582 bytes, big-endian: magic `VGSL` (4), format version (1), salt (16), Argon2id
//! memory KiB (4), iterations (4), parallelism (1), nonce (24), ciphertext of the plaintext plus
//! tag (528). The associated data is the first 54 bytes followed by the slot letter, so a blob
//! only opens as the slot it was sealed for.
//!
//! Plaintext, 512 bytes: content version (1), entropy length (1), imported key count (1),
//! flags (1: bit 0 presence key set, bit 1 backup section key set, bit 2 backup section set,
//! bit 3 no wallet discovery), entropy padded to 32,
//! persona data key (32), presence public key (65), eight imported keys (256), backup section
//! key (32), backup section index (1), imported key occupancy mask (1), backup section salt
//! (16), account 0 byte (1), guardian entropy length (1), guardian entropy padded to 32,
//! reserved (39). Every unused byte comes from the system RNG, so an empty field looks like a
//! full one.
//!
//! Content version 3 added the guardian entropy. Version 2 added the account 0 byte, which then
//! said whether the install was a guardian; a guardian's account 0 is its key on chain, so
//! the value 1 now reserves that account for guarding. Version 1 slots hold random bytes there
//! and read as normal. Older slots read with no guardian entropy and are written as version 3
//! the next time they are sealed.

use zeroize::Zeroizing;

use super::aead::{self, NONCE_LEN, TAG_LEN};
use super::guardian::{GUARDIAN_ENTROPY_LEN, GuardianEntropy};
use super::kdf::{DEVICE_FLOOR, KdfParams, Kek};
use super::{KeyError, SlotId, fill_random};

pub const SLOT_BLOB_LEN: usize = HEADER_LEN + NONCE_LEN + PLAINTEXT_LEN + TAG_LEN;
pub const MAX_IMPORTED_KEYS: usize = 8;

const MAGIC: &[u8; 4] = b"VGSL";
const FORMAT_VERSION: u8 = 0x01;
const CONTENT_VERSION: u8 = 0x03;
const CONTENT_VERSION_V2: u8 = 0x02;
const CONTENT_VERSION_V1: u8 = 0x01;
const HEADER_LEN: usize = 4 + 1 + 16 + 4 + 4 + 1;
const PLAINTEXT_LEN: usize = 512;

const FLAG_PRESENCE: u8 = 0b01;
const FLAG_BACKUP: u8 = 0b10;
const FLAG_SECTION: u8 = 0b100;
const FLAG_NO_DISCOVERY: u8 = 0b1000;

const OFFSET_ENTROPY: usize = 4;
const OFFSET_PERSONA_KEY: usize = 36;
const OFFSET_PRESENCE: usize = 68;
const OFFSET_IMPORTED: usize = 133;
const OFFSET_BACKUP_KEY: usize = 389;
const OFFSET_BACKUP_INDEX: usize = 421;
const OFFSET_MASK: usize = 422;
const OFFSET_BACKUP_SALT: usize = 423;
const OFFSET_ACCOUNT_ZERO: usize = 439;
const OFFSET_GUARDIAN_LEN: usize = 440;
const OFFSET_GUARDIAN: usize = 441;

/// What wallet account 0 is for. On an install that was a guardian before every install became
/// a wallet, account 0 is the guardian key of its existing vaults: the generic signing path
/// refuses it and wallet accounts start at 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountZero {
    Normal,
    ReservedForGuarding,
}

impl AccountZero {
    const fn byte(self) -> u8 {
        match self {
            Self::Normal => 0,
            Self::ReservedForGuarding => 1,
        }
    }

    const fn from_byte(byte: u8) -> Option<Self> {
        match byte {
            0 => Some(Self::Normal),
            1 => Some(Self::ReservedForGuarding),
            _ => None,
        }
    }
}

pub(crate) type SecretKey = Zeroizing<[u8; 32]>;

/// What a slot holds once decrypted.
pub(crate) struct SlotContents {
    pub entropy: Zeroizing<Vec<u8>>,
    pub persona_key: SecretKey,
    pub presence_key: Option<[u8; 65]>,
    pub imported: [Option<SecretKey>; MAX_IMPORTED_KEYS],
    pub backup: Option<BackupLink>,
    pub account_zero: AccountZero,
    /// `None` only in a slot read from before content version 3; filled before it is sealed.
    pub guardian: Option<GuardianEntropy>,
    /// Set on a persona made by sealing the other slot: it never looks for earlier wallets,
    /// so its first open asks the network for nothing that other opens do not.
    pub no_discovery: bool,
}

/// Which section of the backup file is this slot's. The index is fixed when the slot is
/// created, the decoy's as the complement of the real one's, so the two personas can never
/// write the same section. The key that opens the section exists once the slot has written it,
/// together with the salt the section was sealed under, so a later update never has to trust
/// the salt found in the file.
pub(crate) struct BackupLink {
    pub key: Option<SecretKey>,
    pub salt: [u8; 16],
    pub index: u8,
}

/// Parsed blob header; the part that is authenticated as associated data.
pub(crate) struct Header<'a> {
    pub salt: [u8; 16],
    pub params: KdfParams,
    nonce: [u8; NONCE_LEN],
    aad_prefix: &'a [u8],
    ciphertext: &'a [u8],
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum HeaderError {
    Corrupted,
    UnsupportedVersion,
}

pub(crate) fn parse_header(blob: &[u8]) -> Result<Header<'_>, HeaderError> {
    if blob.len() != SLOT_BLOB_LEN || blob.get(..4) != Some(MAGIC.as_slice()) {
        return Err(HeaderError::Corrupted);
    }
    let version = *blob.get(4).ok_or(HeaderError::Corrupted)?;
    if version != FORMAT_VERSION {
        return Err(if version > FORMAT_VERSION {
            HeaderError::UnsupportedVersion
        } else {
            HeaderError::Corrupted
        });
    }
    let salt: [u8; 16] = array_at(blob, 5).ok_or(HeaderError::Corrupted)?;
    let params = KdfParams {
        memory_kib: u32::from_be_bytes(array_at(blob, 21).ok_or(HeaderError::Corrupted)?),
        iterations: u32::from_be_bytes(array_at(blob, 25).ok_or(HeaderError::Corrupted)?),
        parallelism: *blob.get(29).ok_or(HeaderError::Corrupted)?,
    };
    if !params.is_within(&DEVICE_FLOOR) {
        return Err(HeaderError::Corrupted);
    }
    Ok(Header {
        salt,
        params,
        nonce: array_at(blob, HEADER_LEN).ok_or(HeaderError::Corrupted)?,
        aad_prefix: blob.get(..HEADER_LEN).ok_or(HeaderError::Corrupted)?,
        ciphertext: blob
            .get(HEADER_LEN + NONCE_LEN..)
            .ok_or(HeaderError::Corrupted)?,
    })
}

pub(crate) fn array_at<const N: usize>(bytes: &[u8], offset: usize) -> Option<[u8; N]> {
    bytes.get(offset..offset.checked_add(N)?)?.try_into().ok()
}

fn aad(prefix: &[u8], slot: SlotId) -> Vec<u8> {
    let mut aad = prefix.to_vec();
    aad.push(slot.letter());
    aad
}

impl Header<'_> {
    /// `None` when the key is wrong or the blob was altered.
    pub fn open(&self, kek: &Kek, slot: SlotId) -> Option<SlotContents> {
        let plaintext = aead::open(
            kek.as_bytes(),
            &self.nonce,
            &aad(self.aad_prefix, slot),
            self.ciphertext,
        )?;
        SlotContents::from_plaintext(&plaintext)
    }
}

/// Seals `contents` with a fresh nonce.
pub(crate) fn seal(
    contents: &SlotContents,
    kek: &Kek,
    salt: &[u8; 16],
    params: &KdfParams,
    slot: SlotId,
) -> Result<Vec<u8>, KeyError> {
    let nonce = aead::random_nonce()?;
    let mut blob = Vec::with_capacity(SLOT_BLOB_LEN);
    blob.extend_from_slice(MAGIC);
    blob.push(FORMAT_VERSION);
    blob.extend_from_slice(salt);
    blob.extend_from_slice(&params.memory_kib.to_be_bytes());
    blob.extend_from_slice(&params.iterations.to_be_bytes());
    blob.push(params.parallelism);
    let plaintext = contents.to_plaintext()?;
    let ciphertext = aead::seal(kek.as_bytes(), &nonce, &aad(&blob, slot), &plaintext)?;
    blob.extend_from_slice(&nonce);
    blob.extend_from_slice(&ciphertext);
    Ok(blob)
}

impl SlotContents {
    fn to_plaintext(&self) -> Result<Zeroizing<Vec<u8>>, KeyError> {
        let mut out = Zeroizing::new(vec![0u8; PLAINTEXT_LEN]);
        fill_random(&mut out)?;
        let entropy_len = u8::try_from(self.entropy.len()).map_err(|_| KeyError::Internal)?;
        let count = self.imported.iter().flatten().count();
        let mut flags = 0u8;
        if self.presence_key.is_some() {
            flags |= FLAG_PRESENCE;
        }
        if let Some(link) = &self.backup {
            flags |= FLAG_SECTION;
            if link.key.is_some() {
                flags |= FLAG_BACKUP;
            }
        }
        if self.no_discovery {
            flags |= FLAG_NO_DISCOVERY;
        }
        let mut mask = 0u8;
        for (position, key) in self.imported.iter().enumerate() {
            if key.is_some() {
                mask |= 1 << position;
            }
        }
        put(&mut out, 0, &[CONTENT_VERSION, entropy_len])?;
        put(
            &mut out,
            2,
            &[u8::try_from(count).map_err(|_| KeyError::Internal)?, flags],
        )?;
        put(&mut out, OFFSET_ENTROPY, &self.entropy)?;
        put(&mut out, OFFSET_PERSONA_KEY, &*self.persona_key)?;
        if let Some(presence) = &self.presence_key {
            put(&mut out, OFFSET_PRESENCE, presence)?;
        }
        for (position, key) in self.imported.iter().enumerate() {
            if let Some(key) = key {
                put(&mut out, OFFSET_IMPORTED + position * 32, &**key)?;
            }
        }
        if let Some(link) = &self.backup {
            if let Some(key) = &link.key {
                put(&mut out, OFFSET_BACKUP_KEY, &**key)?;
                put(&mut out, OFFSET_BACKUP_SALT, &link.salt)?;
            }
            put(&mut out, OFFSET_BACKUP_INDEX, &[link.index])?;
        }
        put(&mut out, OFFSET_MASK, &[mask])?;
        put(&mut out, OFFSET_ACCOUNT_ZERO, &[self.account_zero.byte()])?;
        let guardian = self.guardian.as_ref().ok_or(KeyError::Internal)?;
        let guardian_len = u8::try_from(GUARDIAN_ENTROPY_LEN).map_err(|_| KeyError::Internal)?;
        put(&mut out, OFFSET_GUARDIAN_LEN, &[guardian_len])?;
        put(&mut out, OFFSET_GUARDIAN, guardian.as_bytes())?;
        Ok(out)
    }

    fn from_plaintext(plaintext: &[u8]) -> Option<Self> {
        if plaintext.len() != PLAINTEXT_LEN {
            return None;
        }
        let version = *plaintext.first()?;
        let account_zero = match version {
            CONTENT_VERSION_V1 => AccountZero::Normal,
            CONTENT_VERSION_V2 | CONTENT_VERSION => {
                AccountZero::from_byte(*plaintext.get(OFFSET_ACCOUNT_ZERO)?)?
            }
            _ => return None,
        };
        let guardian = if version == CONTENT_VERSION {
            if usize::from(*plaintext.get(OFFSET_GUARDIAN_LEN)?) != GUARDIAN_ENTROPY_LEN {
                return None;
            }
            let bytes = plaintext.get(OFFSET_GUARDIAN..OFFSET_GUARDIAN + GUARDIAN_ENTROPY_LEN)?;
            Some(GuardianEntropy::from_bytes(bytes).ok()?)
        } else {
            None
        };
        let entropy_len = usize::from(*plaintext.get(1)?);
        let count = usize::from(*plaintext.get(2)?);
        let flags = *plaintext.get(3)?;
        let mask = *plaintext.get(OFFSET_MASK)?;
        if !(entropy_len == 16 || entropy_len == 32)
            || usize::try_from(mask.count_ones()).ok()? != count
            || flags & !(FLAG_PRESENCE | FLAG_BACKUP | FLAG_SECTION | FLAG_NO_DISCOVERY) != 0
            // A section key without a section to open is not a state the core writes.
            || (flags & FLAG_BACKUP != 0 && flags & FLAG_SECTION == 0)
        {
            return None;
        }
        let entropy = Zeroizing::new(
            plaintext
                .get(OFFSET_ENTROPY..OFFSET_ENTROPY + entropy_len)?
                .to_vec(),
        );
        let persona_key = Zeroizing::new(array_at(plaintext, OFFSET_PERSONA_KEY)?);
        let presence_key = if flags & FLAG_PRESENCE != 0 {
            Some(array_at(plaintext, OFFSET_PRESENCE)?)
        } else {
            None
        };
        let mut imported: [Option<SecretKey>; MAX_IMPORTED_KEYS] = Default::default();
        for (position, entry) in imported.iter_mut().enumerate() {
            if mask & (1 << position) != 0 {
                *entry = Some(Zeroizing::new(array_at(
                    plaintext,
                    OFFSET_IMPORTED + position * 32,
                )?));
            }
        }
        let backup = if flags & FLAG_SECTION != 0 {
            let index = *plaintext.get(OFFSET_BACKUP_INDEX)?;
            if index > 1 {
                return None;
            }
            let (key, salt) = if flags & FLAG_BACKUP != 0 {
                (
                    Some(Zeroizing::new(array_at(plaintext, OFFSET_BACKUP_KEY)?)),
                    array_at(plaintext, OFFSET_BACKUP_SALT)?,
                )
            } else {
                (None, [0; 16])
            };
            Some(BackupLink { key, salt, index })
        } else {
            None
        };
        Some(Self {
            entropy,
            persona_key,
            presence_key,
            imported,
            backup,
            account_zero,
            guardian,
            no_discovery: flags & FLAG_NO_DISCOVERY != 0,
        })
    }
}

fn put(out: &mut [u8], offset: usize, bytes: &[u8]) -> Result<(), KeyError> {
    out.get_mut(offset..offset + bytes.len())
        .ok_or(KeyError::Internal)?
        .copy_from_slice(bytes);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::kdf::{DEVICE_FLOOR, Kek};

    fn contents() -> SlotContents {
        let mut imported: [Option<SecretKey>; MAX_IMPORTED_KEYS] = Default::default();
        imported[1] = Some(Zeroizing::new([0x11; 32]));
        imported[6] = Some(Zeroizing::new([0x66; 32]));
        SlotContents {
            entropy: Zeroizing::new(vec![0xaa; 16]),
            persona_key: Zeroizing::new([0xbb; 32]),
            presence_key: Some([0x04; 65]),
            imported,
            backup: Some(BackupLink {
                key: Some(Zeroizing::new([0xcc; 32])),
                salt: [0xdd; 16],
                index: 1,
            }),
            account_zero: AccountZero::Normal,
            guardian: Some(GuardianEntropy::from_bytes(&[0xee; 16]).unwrap()),
            no_discovery: false,
        }
    }

    fn sealed(slot: SlotId) -> (Vec<u8>, Kek) {
        let kek = Kek::from_bytes([9; 32]);
        let blob = seal(&contents(), &kek, &[3; 16], &DEVICE_FLOOR, slot).unwrap();
        (blob, kek)
    }

    #[test]
    fn the_blob_has_the_documented_size_and_header() {
        let (blob, _) = sealed(SlotId::A);
        assert_eq!(SLOT_BLOB_LEN, 582);
        assert_eq!(blob.len(), 582);
        assert_eq!(&blob[..5], b"VGSL\x01");
        assert_eq!(&blob[5..21], &[3; 16]);
        assert_eq!(&blob[21..25], &65_536u32.to_be_bytes());
        assert_eq!(&blob[25..29], &3u32.to_be_bytes());
        assert_eq!(blob[29], 1);
    }

    #[test]
    fn contents_round_trip_field_by_field() {
        let (blob, kek) = sealed(SlotId::B);
        let header = parse_header(&blob).unwrap();
        assert_eq!(header.salt, [3; 16]);
        assert_eq!(header.params, DEVICE_FLOOR);
        let opened = header.open(&kek, SlotId::B).unwrap();
        assert_eq!(opened.entropy.as_slice(), &[0xaa; 16]);
        assert_eq!(*opened.persona_key, [0xbb; 32]);
        assert_eq!(opened.presence_key, Some([0x04; 65]));
        assert_eq!(opened.imported[1].as_deref(), Some(&[0x11; 32]));
        assert_eq!(opened.imported[6].as_deref(), Some(&[0x66; 32]));
        assert_eq!(opened.imported.iter().flatten().count(), 2);
        let link = opened.backup.unwrap();
        assert_eq!(
            (link.key.as_deref().copied(), link.index),
            (Some([0xcc; 32]), 1)
        );
    }

    #[test]
    fn a_section_without_a_key_round_trips() {
        let mut claimed = contents();
        claimed.backup = Some(BackupLink {
            key: None,
            salt: [0; 16],
            index: 1,
        });
        let kek = Kek::from_bytes([9; 32]);
        let blob = seal(&claimed, &kek, &[3; 16], &DEVICE_FLOOR, SlotId::A).unwrap();
        let opened = parse_header(&blob).unwrap().open(&kek, SlotId::A).unwrap();
        let link = opened.backup.unwrap();
        assert!(link.key.is_none());
        assert_eq!(link.index, 1);
    }

    #[test]
    fn absent_optional_fields_stay_absent() {
        let mut bare = contents();
        bare.presence_key = None;
        bare.backup = None;
        bare.imported = Default::default();
        let kek = Kek::from_bytes([9; 32]);
        let blob = seal(&bare, &kek, &[3; 16], &DEVICE_FLOOR, SlotId::A).unwrap();
        let opened = parse_header(&blob).unwrap().open(&kek, SlotId::A).unwrap();
        assert!(opened.presence_key.is_none() && opened.backup.is_none());
        assert_eq!(opened.imported.iter().flatten().count(), 0);
    }

    #[test]
    fn a_blob_opens_only_as_its_own_slot_with_its_own_key() {
        let (blob, kek) = sealed(SlotId::A);
        let header = parse_header(&blob).unwrap();
        assert!(header.open(&kek, SlotId::B).is_none());
        assert!(header.open(&Kek::from_bytes([8; 32]), SlotId::A).is_none());
    }

    #[test]
    fn flipping_any_byte_breaks_the_blob() {
        let (blob, kek) = sealed(SlotId::A);
        for position in (0..blob.len()).step_by(7) {
            let mut tampered = blob.clone();
            tampered[position] ^= 1;
            let opened = parse_header(&tampered)
                .ok()
                .and_then(|header| header.open(&kek, SlotId::A));
            assert!(opened.is_none(), "byte {position}");
        }
    }

    #[test]
    fn every_seal_uses_a_fresh_nonce() {
        let (first, kek) = sealed(SlotId::A);
        let second = seal(&contents(), &kek, &[3; 16], &DEVICE_FLOOR, SlotId::A).unwrap();
        assert_ne!(first[HEADER_LEN..], second[HEADER_LEN..]);
    }

    #[test]
    fn headers_outside_the_allowed_range_are_corrupted() {
        let (blob, _) = sealed(SlotId::A);
        let weaken = |offset: usize, value: &[u8]| {
            let mut copy = blob.clone();
            copy[offset..offset + value.len()].copy_from_slice(value);
            parse_header(&copy).err()
        };
        assert_eq!(
            weaken(21, &65_535u32.to_be_bytes()),
            Some(HeaderError::Corrupted)
        );
        assert_eq!(
            weaken(21, &(1_048_577u32).to_be_bytes()),
            Some(HeaderError::Corrupted)
        );
        assert_eq!(
            weaken(25, &2u32.to_be_bytes()),
            Some(HeaderError::Corrupted)
        );
        assert_eq!(
            weaken(25, &11u32.to_be_bytes()),
            Some(HeaderError::Corrupted)
        );
        assert_eq!(weaken(29, &[0]), Some(HeaderError::Corrupted));
        assert_eq!(weaken(29, &[5]), Some(HeaderError::Corrupted));
        assert_eq!(weaken(0, b"VGSX"), Some(HeaderError::Corrupted));
        assert_eq!(weaken(4, &[0x02]), Some(HeaderError::UnsupportedVersion));
        assert_eq!(
            parse_header(&blob[..581]).err(),
            Some(HeaderError::Corrupted)
        );
        assert!(weaken(21, &65_536u32.to_be_bytes()).is_none());
    }

    #[test]
    fn plaintext_with_an_inconsistent_count_or_entropy_length_is_rejected() {
        let kek = Kek::from_bytes([9; 32]);
        let good = contents().to_plaintext().unwrap();
        // Bit 4 is unknown, and a section key without its flag for the section is not a state
        // the core writes.
        for (offset, value) in [
            (1usize, 20u8),
            (2, 3),
            (3, 0b1_0000),
            (3, FLAG_PRESENCE | FLAG_BACKUP),
        ] {
            let mut bad = good.to_vec();
            bad[offset] = value;
            assert!(
                SlotContents::from_plaintext(&bad).is_none(),
                "offset {offset}"
            );
        }
        assert!(SlotContents::from_plaintext(&good).is_some());
        let _ = kek;
    }

    #[test]
    fn account_zero_and_guardian_entropy_round_trip_as_content_version_three() {
        let kek = Kek::from_bytes([9; 32]);
        for account_zero in [AccountZero::Normal, AccountZero::ReservedForGuarding] {
            let mut claimed = contents();
            claimed.account_zero = account_zero;
            let plaintext = claimed.to_plaintext().unwrap();
            assert_eq!(plaintext[0], 3);
            assert_eq!(plaintext[OFFSET_ACCOUNT_ZERO], account_zero.byte());
            assert_eq!(plaintext[OFFSET_GUARDIAN_LEN], 16);
            assert_eq!(
                &plaintext[OFFSET_GUARDIAN..OFFSET_GUARDIAN + 16],
                &[0xee; 16]
            );
            let blob = seal(&claimed, &kek, &[3; 16], &DEVICE_FLOOR, SlotId::A).unwrap();
            let opened = parse_header(&blob).unwrap().open(&kek, SlotId::A).unwrap();
            assert_eq!(opened.account_zero, account_zero);
            assert_eq!(opened.guardian.unwrap().as_bytes(), &[0xee; 16]);
        }
    }

    #[test]
    fn the_guardian_field_is_padded_with_random_bytes_up_to_its_reserved_area() {
        let first = contents().to_plaintext().unwrap();
        let second = contents().to_plaintext().unwrap();
        let padding = OFFSET_GUARDIAN + 16..OFFSET_GUARDIAN + 32;
        assert_ne!(first[padding.clone()], second[padding]);
        assert_ne!(
            first[OFFSET_GUARDIAN + 32..],
            second[OFFSET_GUARDIAN + 32..]
        );
    }

    #[test]
    fn a_guardian_length_other_than_sixteen_is_rejected() {
        let mut plaintext = contents().to_plaintext().unwrap().to_vec();
        for length in [0u8, 15, 17, 32, 0xff] {
            plaintext[OFFSET_GUARDIAN_LEN] = length;
            assert!(
                SlotContents::from_plaintext(&plaintext).is_none(),
                "{length}"
            );
        }
    }

    #[test]
    fn older_content_versions_read_without_guardian_entropy() {
        let mut plaintext = contents().to_plaintext().unwrap().to_vec();
        plaintext[0] = 2;
        plaintext[OFFSET_ACCOUNT_ZERO] = 1;
        plaintext[OFFSET_GUARDIAN_LEN] = 0xa7;
        let opened = SlotContents::from_plaintext(&plaintext).unwrap();
        assert_eq!(opened.account_zero, AccountZero::ReservedForGuarding);
        assert!(opened.guardian.is_none());

        plaintext[0] = 1;
        let opened = SlotContents::from_plaintext(&plaintext).unwrap();
        assert_eq!(opened.account_zero, AccountZero::Normal);
        assert!(opened.guardian.is_none());
    }

    #[test]
    fn a_slot_without_guardian_entropy_is_never_sealed() {
        let mut claimed = contents();
        claimed.guardian = None;
        let kek = Kek::from_bytes([9; 32]);
        assert_eq!(
            seal(&claimed, &kek, &[3; 16], &DEVICE_FLOOR, SlotId::A).err(),
            Some(KeyError::Internal)
        );
    }

    #[test]
    fn an_unknown_account_zero_byte_or_content_version_is_rejected() {
        let mut plaintext = contents().to_plaintext().unwrap().to_vec();
        plaintext[OFFSET_ACCOUNT_ZERO] = 2;
        assert!(SlotContents::from_plaintext(&plaintext).is_none());
        plaintext[OFFSET_ACCOUNT_ZERO] = 0;
        for version in [0u8, 4] {
            plaintext[0] = version;
            assert!(SlotContents::from_plaintext(&plaintext).is_none());
        }
    }
}
