//! XChaCha20-Poly1305 with caller-supplied associated data. Nonces are always fresh 24-byte
//! random values, which is safe at this size.

use chacha20poly1305::aead::{AeadInOut, KeyInit};
use chacha20poly1305::{Key, XChaCha20Poly1305, XNonce};
use zeroize::Zeroizing;

use super::{KeyError, fill_random};

pub(crate) const NONCE_LEN: usize = 24;
pub(crate) const TAG_LEN: usize = 16;

pub(crate) fn random_nonce() -> Result<[u8; NONCE_LEN], KeyError> {
    let mut nonce = [0u8; NONCE_LEN];
    fill_random(&mut nonce)?;
    Ok(nonce)
}

/// Returns ciphertext followed by the tag.
pub(crate) fn seal(
    key: &[u8; 32],
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    plaintext: &[u8],
) -> Result<Vec<u8>, KeyError> {
    let cipher = XChaCha20Poly1305::new(&Key::from(*key));
    // The buffer holds the plaintext until encryption finishes, including on the error path.
    let mut buffer = Zeroizing::new(Vec::new());
    buffer
        .try_reserve_exact(plaintext.len() + TAG_LEN)
        .map_err(|_| KeyError::InsufficientMemory)?;
    buffer.extend_from_slice(plaintext);
    cipher
        .encrypt_in_place(&XNonce::from(*nonce), aad, &mut *buffer)
        .map_err(|_| KeyError::Internal)?;
    Ok(buffer.to_vec())
}

/// `None` for any failure: wrong key, wrong associated data or tampering look the same.
pub(crate) fn open(
    key: &[u8; 32],
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    ciphertext: &[u8],
) -> Option<Zeroizing<Vec<u8>>> {
    let cipher = XChaCha20Poly1305::new(&Key::from(*key));
    let mut buffer = Zeroizing::new(Vec::new());
    buffer.try_reserve_exact(ciphertext.len()).ok()?;
    buffer.extend_from_slice(ciphertext);
    cipher
        .decrypt_in_place(&XNonce::from(*nonce), aad, &mut *buffer)
        .ok()?;
    Some(buffer)
}
