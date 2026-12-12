use super::backup::OpenedBackup;
use super::filter::setup_filter;
use super::kdf::{self, DEVICE_FLOOR, KdfParams, Kek};
use super::session::{Session, new_contents, parse_presence_key};
use super::slot::{self, BackupLink, HeaderError, SlotContents, SlotMode};
use super::store::{self, EMPTY_DOCUMENT};
use super::{Hardware, KeyError, SlotId, UnlockError, fill_random, validate_pin};
use crate::derivation::Entropy;

/// Inner blobs. The native module applies the outer hardware wrap before storing them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Provisioned {
    pub slot_a: Vec<u8>,
    /// Sealed under a random key nobody keeps, until a duress PIN replaces it.
    pub slot_b: Vec<u8>,
    pub store_a: Vec<u8>,
    pub store_b: Vec<u8>,
    pub install_salt: [u8; 32],
    pub filter: Vec<u8>,
}

type PresencePair = (Option<[u8; 65]>, Option<[u8; 65]>);

fn presence_pair(a: Option<&[u8]>, b: Option<&[u8]>) -> Result<PresencePair, KeyError> {
    match (a, b) {
        (Some(a), Some(b)) => Ok((Some(parse_presence_key(a)?), Some(parse_presence_key(b)?))),
        (None, None) => Ok((None, None)),
        _ => Err(KeyError::InvalidPresenceKey),
    }
}

/// Sets up both slots for a new install from `entropy`. The decoy's entropy comes from it, so
/// restoring `entropy` restores both personas.
pub fn provision(
    entropy: &Entropy,
    mode: SlotMode,
    pin: &[u8],
    params: &KdfParams,
    presence_key_a: Option<&[u8]>,
    presence_key_b: Option<&[u8]>,
    hardware: &dyn Hardware,
) -> Result<Provisioned, KeyError> {
    let contents = new_contents(entropy.as_bytes(), None, mode)?;
    build(
        contents,
        None,
        pin,
        params,
        presence_key_a,
        presence_key_b,
        hardware,
    )
}

/// Like [`provision`], with the entropy, imported keys, lists and backup link from a backup.
pub fn restore(
    backup: &OpenedBackup,
    mode: SlotMode,
    pin: &[u8],
    params: &KdfParams,
    presence_key_a: Option<&[u8]>,
    presence_key_b: Option<&[u8]>,
    hardware: &dyn Hardware,
) -> Result<Provisioned, KeyError> {
    let mut contents = new_contents(&backup.entropy, None, mode)?;
    contents.imported = backup.imported_keys();
    contents.backup = Some(backup.link());
    build(
        contents,
        Some(&backup.lists),
        pin,
        params,
        presence_key_a,
        presence_key_b,
        hardware,
    )
}

fn build(
    mut contents_a: SlotContents,
    lists: Option<&[u8]>,
    pin: &[u8],
    params: &KdfParams,
    presence_key_a: Option<&[u8]>,
    presence_key_b: Option<&[u8]>,
    hardware: &dyn Hardware,
) -> Result<Provisioned, KeyError> {
    validate_pin(pin)?;
    if !params.is_within(&DEVICE_FLOOR) {
        return Err(KeyError::InvalidParams);
    }
    let (presence_a, presence_b) = presence_pair(presence_key_a, presence_key_b)?;
    contents_a.presence_key = presence_a;
    let entropy = Entropy::from_bytes(&contents_a.entropy).map_err(|_| KeyError::InvalidEntropy)?;
    let decoy = entropy.decoy().map_err(|_| KeyError::Internal)?;
    let mut contents_b = new_contents(decoy.as_bytes(), presence_b, contents_a.mode)?;

    // Each persona owns one section of the backup file for good. Fixing the pair here, the
    // decoy's as the complement of the real one's, means they can never write the same one.
    let index_a = match &contents_a.backup {
        Some(link) => link.index,
        None => {
            let mut coin = [0u8; 1];
            fill_random(&mut coin)?;
            let index = coin[0] & 1;
            contents_a.backup = Some(BackupLink {
                key: None,
                salt: [0; 16],
                index,
            });
            index
        }
    };
    contents_b.backup = Some(BackupLink {
        key: None,
        salt: [0; 16],
        index: index_a ^ 1,
    });

    let mut salt_a = [0u8; 16];
    let mut salt_b = [0u8; 16];
    let mut install_salt = [0u8; 32];
    fill_random(&mut salt_a)?;
    fill_random(&mut salt_b)?;
    fill_random(&mut install_salt)?;

    let kek_a = kdf::derive_kek(pin, &salt_a, params, SlotId::A, hardware)?;
    let kek_b = Kek::random()?;
    Ok(Provisioned {
        slot_a: slot::seal(&contents_a, &kek_a, &salt_a, params, SlotId::A)?,
        slot_b: slot::seal(&contents_b, &kek_b, &salt_b, params, SlotId::B)?,
        store_a: store::seal_store(
            &contents_a.persona_key,
            SlotId::A,
            lists.unwrap_or(EMPTY_DOCUMENT),
        )?,
        store_b: store::seal_store(&contents_b.persona_key, SlotId::B, EMPTY_DOCUMENT)?,
        install_salt,
        filter: setup_filter(&install_salt, &contents_a.entropy, &contents_b.entropy)?,
    })
}

fn header_error(error: HeaderError) -> UnlockError {
    match error {
        HeaderError::Corrupted => UnlockError::Corrupted,
        HeaderError::UnsupportedVersion => UnlockError::UnsupportedVersion,
    }
}

fn key_error(error: KeyError) -> UnlockError {
    match error {
        KeyError::Hardware => UnlockError::Hardware,
        _ => UnlockError::Internal,
    }
}

/// Two Argon2id runs, two hardware derivations and two AEAD opens, whatever the PIN. The
/// result comes from whichever slot opened, and no step branches on which one that was.
pub fn unlock(
    pin: &[u8],
    slot_a: &[u8],
    slot_b: &[u8],
    hardware: &dyn Hardware,
) -> Result<Session, UnlockError> {
    let header_a = slot::parse_header(slot_a).map_err(header_error)?;
    let header_b = slot::parse_header(slot_b).map_err(header_error)?;
    let (a_a, a_b) = kdf::argon2id_both(
        (pin, &header_a.salt, header_a.params),
        (pin, &header_b.salt, header_b.params),
    );
    let a_a = a_a.map_err(key_error)?;
    let a_b = a_b.map_err(key_error)?;
    let kek_a = kdf::finish_kek(&a_a, &header_a.salt, SlotId::A, hardware).map_err(key_error)?;
    let kek_b = kdf::finish_kek(&a_b, &header_b.salt, SlotId::B, hardware).map_err(key_error)?;
    let opened_a = header_a.open(&kek_a, SlotId::A);
    let opened_b = header_b.open(&kek_b, SlotId::B);
    select(
        (opened_a, kek_a, header_a.salt, header_a.params),
        (opened_b, kek_b, header_b.salt, header_b.params),
    )
}

/// Keys come from the two biometric blobs, unwrapped natively after one prompt. Both slots are
/// still tried so the work does not depend on the enrolled persona.
pub fn unlock_with_keys(
    key_a: &[u8],
    key_b: &[u8],
    slot_a: &[u8],
    slot_b: &[u8],
) -> Result<Session, UnlockError> {
    let header_a = slot::parse_header(slot_a).map_err(header_error)?;
    let header_b = slot::parse_header(slot_b).map_err(header_error)?;
    let kek = |key: &[u8]| -> Kek {
        // A wrong-length key cannot open anything; a zero key stands in so the open still runs.
        Kek::from_bytes(key.try_into().unwrap_or([0u8; 32]))
    };
    let kek_a = kek(key_a);
    let kek_b = kek(key_b);
    let opened_a = header_a.open(&kek_a, SlotId::A);
    let opened_b = header_b.open(&kek_b, SlotId::B);
    select(
        (opened_a, kek_a, header_a.salt, header_a.params),
        (opened_b, kek_b, header_b.salt, header_b.params),
    )
}

type Attempt = (Option<SlotContents>, Kek, [u8; 16], KdfParams);

fn select(a: Attempt, b: Attempt) -> Result<Session, UnlockError> {
    let (slot, (contents, kek, salt, params)) = match (a, b) {
        ((Some(contents), kek, salt, params), _) => (SlotId::A, (contents, kek, salt, params)),
        (_, (Some(contents), kek, salt, params)) => (SlotId::B, (contents, kek, salt, params)),
        _ => return Err(UnlockError::WrongPin),
    };
    Ok(Session::new(slot, contents, kek, salt, params))
}
