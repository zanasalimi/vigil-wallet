//! Persona stores: a fixed 1 MiB plaintext (4-byte big-endian length, CBOR document, random
//! padding) sealed under the persona data key. Blob: nonce (24) then ciphertext and tag. The
//! associated data is `VGPS`, the store version and the slot letter. Every store is the same
//! size whatever it holds.

use zeroize::Zeroizing;

use super::aead::{self, NONCE_LEN, TAG_LEN};
use super::{KeyError, SlotId, fill_random};

pub const STORE_PLAINTEXT_LEN: usize = 1024 * 1024;
pub const STORE_BLOB_LEN: usize = NONCE_LEN + STORE_PLAINTEXT_LEN + TAG_LEN;

const STORE_VERSION: u8 = 0x01;
const LENGTH_PREFIX: usize = 4;

/// An empty CBOR map.
pub(crate) const EMPTY_DOCUMENT: &[u8] = &[0xa0];

fn aad(slot: SlotId) -> [u8; 6] {
    [b'V', b'G', b'P', b'S', STORE_VERSION, slot.letter()]
}

pub(crate) fn seal_store(
    persona_key: &[u8; 32],
    slot: SlotId,
    document: &[u8],
) -> Result<Vec<u8>, KeyError> {
    if document.len() > STORE_PLAINTEXT_LEN - LENGTH_PREFIX {
        return Err(KeyError::StoreTooLarge);
    }
    let mut plaintext = Zeroizing::new(vec![0u8; STORE_PLAINTEXT_LEN]);
    fill_random(&mut plaintext)?;
    let length = u32::try_from(document.len()).map_err(|_| KeyError::StoreTooLarge)?;
    let (prefix, rest) = plaintext.split_at_mut(LENGTH_PREFIX);
    prefix.copy_from_slice(&length.to_be_bytes());
    rest.get_mut(..document.len())
        .ok_or(KeyError::StoreTooLarge)?
        .copy_from_slice(document);
    let nonce = aead::random_nonce()?;
    let ciphertext = aead::seal(persona_key, &nonce, &aad(slot), &plaintext)?;
    let mut blob = Vec::with_capacity(STORE_BLOB_LEN);
    blob.extend_from_slice(&nonce);
    blob.extend_from_slice(&ciphertext);
    Ok(blob)
}

pub(crate) fn open_store(
    persona_key: &[u8; 32],
    slot: SlotId,
    blob: &[u8],
) -> Result<Zeroizing<Vec<u8>>, KeyError> {
    if blob.len() != STORE_BLOB_LEN {
        return Err(KeyError::Corrupted);
    }
    let (nonce, ciphertext) = blob.split_at(NONCE_LEN);
    let nonce: [u8; NONCE_LEN] = nonce.try_into().map_err(|_| KeyError::Corrupted)?;
    let plaintext =
        aead::open(persona_key, &nonce, &aad(slot), ciphertext).ok_or(KeyError::Corrupted)?;
    let (prefix, rest) = plaintext.split_at(LENGTH_PREFIX);
    let length = usize::try_from(u32::from_be_bytes(
        prefix.try_into().map_err(|_| KeyError::Corrupted)?,
    ))
    .map_err(|_| KeyError::Corrupted)?;
    Ok(Zeroizing::new(
        rest.get(..length).ok_or(KeyError::Corrupted)?.to_vec(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: [u8; 32] = [5; 32];

    #[test]
    fn a_store_is_one_mebibyte_plus_nonce_and_tag_whatever_it_holds() {
        assert_eq!(STORE_BLOB_LEN, 1_048_616);
        for document in [
            &b""[..],
            EMPTY_DOCUMENT,
            &[7u8; 100_000],
            &vec![9u8; STORE_PLAINTEXT_LEN - 4],
        ] {
            assert_eq!(
                seal_store(&KEY, SlotId::A, document).unwrap().len(),
                STORE_BLOB_LEN
            );
        }
    }

    #[test]
    fn documents_round_trip() {
        for document in [
            &b""[..],
            EMPTY_DOCUMENT,
            &[7u8; 100_000],
            &vec![9u8; STORE_PLAINTEXT_LEN - 4],
        ] {
            let blob = seal_store(&KEY, SlotId::B, document).unwrap();
            assert_eq!(
                open_store(&KEY, SlotId::B, &blob).unwrap().as_slice(),
                document
            );
        }
    }

    #[test]
    fn a_document_that_does_not_fit_is_refused() {
        assert_eq!(
            seal_store(&KEY, SlotId::A, &vec![0; STORE_PLAINTEXT_LEN - 3]),
            Err(KeyError::StoreTooLarge)
        );
    }

    #[test]
    fn the_blob_is_bound_to_key_slot_and_content() {
        let blob = seal_store(&KEY, SlotId::A, b"doc").unwrap();
        assert_eq!(
            open_store(&[6; 32], SlotId::A, &blob),
            Err(KeyError::Corrupted)
        );
        assert_eq!(open_store(&KEY, SlotId::B, &blob), Err(KeyError::Corrupted));
        assert_eq!(
            open_store(&KEY, SlotId::A, &blob[1..]),
            Err(KeyError::Corrupted)
        );
        for position in [0, 23, 24, 1000, STORE_BLOB_LEN - 1] {
            let mut tampered = blob.clone();
            tampered[position] ^= 1;
            assert_eq!(
                open_store(&KEY, SlotId::A, &tampered),
                Err(KeyError::Corrupted)
            );
        }
    }

    #[test]
    fn padding_is_random_so_equal_documents_seal_differently() {
        let first = seal_store(&KEY, SlotId::A, b"doc").unwrap();
        let second = seal_store(&KEY, SlotId::A, b"doc").unwrap();
        assert_ne!(first, second);
    }
}
