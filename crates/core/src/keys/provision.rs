use super::backup::OpenedBackup;
use super::filter::setup_filter;
use super::guardian::GuardianEntropy;
use super::kdf::{self, DEVICE_FLOOR, KdfParams, Kek};
use super::password::normalised;
use super::session::{Session, new_contents, parse_presence_key};
use super::slot::{self, AccountZero, BackupLink, HeaderError, SlotContents};
use super::store::{self, EMPTY_DOCUMENT};
use super::{Hardware, KeyError, SlotId, UnlockError, fill_random, validate_for_set};
use crate::derivation::Entropy;

/// Inner blobs. The native module applies the outer hardware wrap before storing them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Provisioned {
    pub slot_a: Vec<u8>,
    /// Sealed under a random key nobody keeps, until a second password replaces it.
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

/// Sets up both slots for a new install from `entropy`, with fresh guardian entropy whether or
/// not the user ever guards. The second persona's wallet and guardian entropy come from these,
/// so restoring both sets of words restores both personas.
pub fn provision(
    entropy: &Entropy,
    password: &[u8],
    params: &KdfParams,
    presence_key_a: Option<&[u8]>,
    presence_key_b: Option<&[u8]>,
    hardware: &dyn Hardware,
) -> Result<Provisioned, KeyError> {
    let contents = new_contents(
        entropy.as_bytes(),
        None,
        AccountZero::Normal,
        GuardianEntropy::generate()?,
    )?;
    build(
        contents,
        None,
        password,
        params,
        presence_key_a,
        presence_key_b,
        hardware,
    )
}

/// Like [`provision`], with the entropy, imported keys, address book and backup link from a backup.
/// The file holds no guardian entropy: guardian words are restored on their own.
pub fn restore(
    backup: &OpenedBackup,
    password: &[u8],
    params: &KdfParams,
    presence_key_a: Option<&[u8]>,
    presence_key_b: Option<&[u8]>,
    hardware: &dyn Hardware,
) -> Result<Provisioned, KeyError> {
    let mut contents = new_contents(
        &backup.entropy,
        None,
        AccountZero::Normal,
        GuardianEntropy::generate()?,
    )?;
    contents.imported = backup.imported_keys();
    contents.backup = Some(backup.link());
    build(
        contents,
        Some(&backup.store_document()?),
        password,
        params,
        presence_key_a,
        presence_key_b,
        hardware,
    )
}

fn build(
    mut contents_a: SlotContents,
    store_a: Option<&[u8]>,
    password: &[u8],
    params: &KdfParams,
    presence_key_a: Option<&[u8]>,
    presence_key_b: Option<&[u8]>,
    hardware: &dyn Hardware,
) -> Result<Provisioned, KeyError> {
    validate_for_set(password)?;
    let password = normalised(password)?;
    if !params.is_within(&DEVICE_FLOOR) {
        return Err(KeyError::InvalidParams);
    }
    let (presence_a, presence_b) = presence_pair(presence_key_a, presence_key_b)?;
    contents_a.presence_key = presence_a;
    let entropy = Entropy::from_bytes(&contents_a.entropy).map_err(|_| KeyError::InvalidEntropy)?;
    let decoy = entropy.decoy().map_err(|_| KeyError::Internal)?;
    let guardian_b = contents_a
        .guardian
        .as_ref()
        .ok_or(KeyError::Internal)?
        .decoy()?;
    let mut contents_b = new_contents(
        decoy.as_bytes(),
        presence_b,
        contents_a.account_zero,
        guardian_b,
    )?;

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

    let kek_a = kdf::derive_kek(&password, &salt_a, params, SlotId::A, hardware)?;
    let kek_b = Kek::random()?;
    Ok(Provisioned {
        slot_a: slot::seal(&contents_a, &kek_a, &salt_a, params, SlotId::A)?,
        slot_b: slot::seal(&contents_b, &kek_b, &salt_b, params, SlotId::B)?,
        store_a: store::seal_store(
            &contents_a.persona_key,
            SlotId::A,
            store_a.unwrap_or(EMPTY_DOCUMENT),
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

/// Two Argon2id runs, two hardware derivations and two AEAD opens, whatever the password. The
/// result comes from whichever slot opened, and no step branches on which one that was.
/// Input that could never have been set is wrong without any work.
pub fn unlock(
    password: &[u8],
    slot_a: &[u8],
    slot_b: &[u8],
    hardware: &dyn Hardware,
) -> Result<Session, UnlockError> {
    let password = normalised(password).map_err(|_| UnlockError::WrongPin)?;
    let legacy = validate_for_set(&password).is_err();
    let header_a = slot::parse_header(slot_a).map_err(header_error)?;
    let header_b = slot::parse_header(slot_b).map_err(header_error)?;
    let (a_a, a_b) = kdf::argon2id_both(
        (&password, &header_a.salt, header_a.params),
        (&password, &header_b.salt, header_b.params),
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
        legacy,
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
        false,
    )
}

type Attempt = (Option<SlotContents>, Kek, [u8; 16], KdfParams);

fn select(a: Attempt, b: Attempt, legacy: bool) -> Result<Session, UnlockError> {
    let (slot, (contents, kek, salt, params)) = match (a, b) {
        ((Some(contents), kek, salt, params), _) => (SlotId::A, (contents, kek, salt, params)),
        (_, (Some(contents), kek, salt, params)) => (SlotId::B, (contents, kek, salt, params)),
        _ => return Err(UnlockError::WrongPin),
    };
    Session::new(slot, contents, kek, salt, params, legacy).map_err(key_error)
}

#[cfg(test)]
mod tests {
    use zeroize::Zeroizing;

    use super::*;
    use crate::keys::{HardwareError, HardwareKind, SLOT_BLOB_LEN};

    struct Echo;

    impl Hardware for Echo {
        fn kind(&self) -> HardwareKind {
            HardwareKind::Hmac
        }

        fn derive(&self, _: SlotId, input: &[u8]) -> Result<Zeroizing<Vec<u8>>, HardwareError> {
            Ok(Zeroizing::new(input.to_vec()))
        }
    }

    const LEGACY_PIN: &[u8] = b"482913";
    const NEW_PASSWORD: &[u8] = b"plum orbit cascade 48";
    const SECOND_PASSWORD: &[u8] = b"quiet harbour lantern 7";

    /// Both slots of an install from before passwords: slot A under a 6-digit PIN, slot B
    /// under a key nobody keeps.
    fn legacy_install() -> (Vec<u8>, Vec<u8>) {
        let entropy = Entropy::from_bytes(&[7; 16]).unwrap();
        let mut contents_a = new_contents(
            entropy.as_bytes(),
            None,
            AccountZero::Normal,
            GuardianEntropy::generate().unwrap(),
        )
        .unwrap();
        contents_a.backup = Some(BackupLink {
            key: None,
            salt: [0; 16],
            index: 0,
        });
        let decoy = entropy.decoy().unwrap();
        let contents_b = new_contents(
            decoy.as_bytes(),
            None,
            AccountZero::Normal,
            GuardianEntropy::generate().unwrap(),
        )
        .unwrap();
        let params = DEVICE_FLOOR;
        let kek_a = kdf::derive_kek(LEGACY_PIN, &[1; 16], &params, SlotId::A, &Echo).unwrap();
        let slot_a = slot::seal(&contents_a, &kek_a, &[1; 16], &params, SlotId::A).unwrap();
        let slot_b = slot::seal(
            &contents_b,
            &Kek::random().unwrap(),
            &[2; 16],
            &params,
            SlotId::B,
        )
        .unwrap();
        (slot_a, slot_b)
    }

    #[test]
    fn a_legacy_pin_opens_its_slot_and_must_be_replaced_without_asking_for_it_again() {
        let (slot_a, slot_b) = legacy_install();
        let mut session = unlock(LEGACY_PIN, &slot_a, &slot_b, &Echo).unwrap();
        assert!(session.must_set_password());
        assert_eq!(
            session
                .change_password(None, b"123456", &slot_b, &Echo)
                .err(),
            Some(KeyError::WeakPassword)
        );
        let resealed = session
            .change_password(None, NEW_PASSWORD, &slot_b, &Echo)
            .unwrap();
        assert_eq!(resealed.len(), SLOT_BLOB_LEN);
        assert!(!session.must_set_password());

        assert_eq!(
            unlock(LEGACY_PIN, &resealed, &slot_b, &Echo).err(),
            Some(UnlockError::WrongPin)
        );
        let reopened = unlock(NEW_PASSWORD, &resealed, &slot_b, &Echo).unwrap();
        assert!(!reopened.must_set_password());
        assert_eq!(reopened.address(0).unwrap(), session.address(0).unwrap());
    }

    #[test]
    fn the_migration_sets_the_second_password_and_that_slot_needs_no_migration() {
        let (slot_a, slot_b) = legacy_install();
        let mut session = unlock(LEGACY_PIN, &slot_a, &slot_b, &Echo).unwrap();
        let resealed = session
            .change_password(None, NEW_PASSWORD, &slot_b, &Echo)
            .unwrap();
        let other = session
            .seal_other(None, SECOND_PASSWORD, None, &Echo)
            .unwrap();
        let second = unlock(SECOND_PASSWORD, &resealed, &other.slot, &Echo).unwrap();
        assert_eq!(second.slot(), SlotId::B);
        assert!(!second.must_set_password());
    }

    #[test]
    fn only_a_legacy_session_may_skip_the_current_password() {
        let (slot_a, slot_b) = legacy_install();
        let mut legacy = unlock(LEGACY_PIN, &slot_a, &slot_b, &Echo).unwrap();
        let resealed = legacy
            .change_password(None, NEW_PASSWORD, &slot_b, &Echo)
            .unwrap();
        let mut session = unlock(NEW_PASSWORD, &resealed, &slot_b, &Echo).unwrap();
        assert_eq!(
            session
                .change_password(None, SECOND_PASSWORD, &slot_b, &Echo)
                .err(),
            Some(KeyError::WrongPin)
        );
        assert_eq!(
            session.seal_other(None, SECOND_PASSWORD, None, &Echo).err(),
            Some(KeyError::WrongPin)
        );
    }

    #[test]
    fn a_slot_from_before_guardian_entropy_gets_it_on_opening_and_stores_it_once() {
        let mut contents = new_contents(
            &[7; 16],
            None,
            AccountZero::ReservedForGuarding,
            GuardianEntropy::generate().unwrap(),
        )
        .unwrap();
        contents.guardian = None;
        let kek = Kek::from_bytes([5; 32]);
        let mut session = Session::new(
            SlotId::B,
            contents,
            Kek::from_bytes([5; 32]),
            [1; 16],
            DEVICE_FLOOR,
            false,
        )
        .unwrap();
        let tree = crate::keys::GuardianKey::Tree { index: 0 };
        let address = session.guardian_address(tree).unwrap();
        let blob = session.migrated_slot().unwrap().unwrap();
        assert_eq!(session.migrated_slot().unwrap(), None);

        let opened = slot::parse_header(&blob)
            .unwrap()
            .open(&kek, SlotId::B)
            .unwrap();
        assert_eq!(opened.account_zero, AccountZero::ReservedForGuarding);
        let reopened = Session::new(SlotId::B, opened, kek, [1; 16], DEVICE_FLOOR, false).unwrap();
        assert_eq!(reopened.guardian_address(tree).unwrap(), address);
        assert!(!reopened.upgraded);
    }

    #[test]
    fn a_new_install_seals_the_derived_guardian_entropy_into_slot_b() {
        let entropy = Entropy::from_bytes(&[7; 16]).unwrap();
        let provisioned =
            provision(&entropy, NEW_PASSWORD, &DEVICE_FLOOR, None, None, &Echo).unwrap();
        let real = unlock(
            NEW_PASSWORD,
            &provisioned.slot_a,
            &provisioned.slot_b,
            &Echo,
        )
        .unwrap();
        assert!(!real.upgraded);
        let sealed = real
            .seal_other(Some(NEW_PASSWORD), SECOND_PASSWORD, None, &Echo)
            .unwrap();
        let second = unlock(SECOND_PASSWORD, &provisioned.slot_a, &sealed.slot, &Echo).unwrap();
        let expected = real.guardian().unwrap().decoy().unwrap();
        assert_eq!(second.guardian().unwrap().as_bytes(), expected.as_bytes());
        assert!(!second.reserves_account_zero());
    }

    #[test]
    fn input_that_could_never_have_been_set_is_wrong_without_any_work() {
        let (slot_a, slot_b) = legacy_install();
        for input in [&b""[..], &[0xff; 8], &[b'a'; 257]] {
            assert_eq!(
                unlock(input, &slot_a, &slot_b, &Echo).err(),
                Some(UnlockError::WrongPin)
            );
        }
    }
}
