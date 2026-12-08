//! secp256k1 signatures for the three request kinds the wallet signs: EIP-1559 transactions,
//! legacy EIP-155 transactions and `personal_sign` messages. Nonces are RFC 6979 and `s` is
//! always in the lower half of the curve order.

use alloy_primitives::{Address, keccak256};
use alloy_rlp::{Decodable, Encodable, Header};
use k256::ecdsa::SigningKey;

use crate::keys::KeyError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum SignatureError {
    #[error("The private key is not a valid secp256k1 key.")]
    InvalidKey,
    #[error("The transaction is not an EIP-1559 or EIP-155 legacy transaction.")]
    UnsupportedTransaction,
    #[error("The transaction encoding is malformed.")]
    MalformedTransaction,
    #[error("The transaction is for another chain.")]
    ChainMismatch,
}

const EIP_1559_TYPE: u8 = 0x02;

fn signing_key(key: &[u8; 32]) -> Result<SigningKey, SignatureError> {
    SigningKey::from_slice(key).map_err(|_| SignatureError::InvalidKey)
}

pub fn address_of(key: &[u8; 32]) -> Result<Address, KeyError> {
    let key = signing_key(key).map_err(|_| KeyError::InvalidKey)?;
    let point = key.verifying_key().to_sec1_point(false);
    let coordinates: &[u8; 64] = point
        .as_bytes()
        .get(1..)
        .and_then(|tail| tail.try_into().ok())
        .ok_or(KeyError::InvalidKey)?;
    Ok(Address::from_word(keccak256(coordinates)))
}

struct RawSignature {
    r: [u8; 32],
    s: [u8; 32],
    parity: bool,
}

/// RLP integers have no leading zero bytes.
fn trimmed(value: &[u8; 32]) -> &[u8] {
    let start = value.iter().position(|byte| *byte != 0).unwrap_or(32);
    value.get(start..).unwrap_or_default()
}

fn sign_hash(key: &[u8; 32], hash: &[u8; 32]) -> Result<RawSignature, SignatureError> {
    let key = signing_key(key)?;
    let (signature, recovery) = key.sign_prehash_recoverable(hash);
    // Normalising `s` mirrors the point, which flips the recovery parity.
    let low = signature.normalize_s();
    let parity = recovery.is_y_odd() ^ (low != signature);
    let bytes = low.to_bytes();
    let (r, s) = bytes.split_at(32);
    Ok(RawSignature {
        r: r.try_into().map_err(|_| SignatureError::InvalidKey)?,
        s: s.try_into().map_err(|_| SignatureError::InvalidKey)?,
        parity,
    })
}

/// `personal_sign`: the signature of `keccak256("\x19Ethereum Signed Message:\n" || len ||
/// message)` as `r || s || v` with `v` of 27 or 28.
pub fn sign_personal_message(key: &[u8; 32], message: &[u8]) -> Result<[u8; 65], SignatureError> {
    let mut prefixed = format!("\x19Ethereum Signed Message:\n{}", message.len()).into_bytes();
    prefixed.extend_from_slice(message);
    sign_digest(key, &keccak256(&prefixed).0)
}

/// Signs a 32-byte digest the caller has already built, as `r || s || v` with `v` of 27 or
/// 28. The only caller is the EIP-712 path, where the digest comes from the typed-data hash.
pub fn sign_digest(key: &[u8; 32], digest: &[u8; 32]) -> Result<[u8; 65], SignatureError> {
    let signature = sign_hash(key, digest)?;
    let mut out = [0u8; 65];
    let (r, rest) = out.split_at_mut(32);
    let (s, v) = rest.split_at_mut(32);
    r.copy_from_slice(&signature.r);
    s.copy_from_slice(&signature.s);
    v.copy_from_slice(&[27 + u8::from(signature.parity)]);
    Ok(out)
}

/// The items of an RLP list as their raw encodings, with the list's total consumed length
/// checked against the buffer so trailing bytes are an error.
fn list_items(mut buffer: &[u8]) -> Result<Vec<&[u8]>, SignatureError> {
    let malformed = |_| SignatureError::MalformedTransaction;
    let header = Header::decode(&mut buffer).map_err(malformed)?;
    if !header.list || header.payload_length != buffer.len() {
        return Err(SignatureError::MalformedTransaction);
    }
    let mut items = Vec::new();
    while !buffer.is_empty() {
        let before = buffer;
        let item = Header::decode(&mut buffer).map_err(malformed)?;
        buffer = buffer
            .get(item.payload_length..)
            .ok_or(SignatureError::MalformedTransaction)?;
        let consumed = before.len() - buffer.len();
        items.push(
            before
                .get(..consumed)
                .ok_or(SignatureError::MalformedTransaction)?,
        );
    }
    Ok(items)
}

fn rlp_list(items: &[&[u8]], tail: &[&dyn Encodable]) -> Vec<u8> {
    let payload_length = items.iter().map(|item| item.len()).sum::<usize>()
        + tail.iter().map(|value| value.length()).sum::<usize>();
    let mut out = Vec::with_capacity(payload_length + 9);
    Header {
        list: true,
        payload_length,
    }
    .encode(&mut out);
    for item in items {
        out.extend_from_slice(item);
    }
    for value in tail {
        value.encode(&mut out);
    }
    out
}

fn item_u64(mut item: &[u8]) -> Result<u64, SignatureError> {
    u64::decode(&mut item).map_err(|_| SignatureError::MalformedTransaction)
}

/// Signs an unsigned EIP-1559 (`0x02 || rlp([...9 fields])`) or EIP-155 legacy
/// (`rlp([nonce, gasPrice, gasLimit, to, value, data, chainId, 0, 0])`) transaction exactly as
/// given and returns the signed transaction. The chain ID inside the transaction must equal
/// `chain_id`.
pub fn sign_transaction(
    key: &[u8; 32],
    chain_id: u64,
    unsigned: &[u8],
) -> Result<Vec<u8>, SignatureError> {
    let first = *unsigned
        .first()
        .ok_or(SignatureError::MalformedTransaction)?;
    let hash = keccak256(unsigned).0;
    if first == EIP_1559_TYPE {
        let items = list_items(
            unsigned
                .get(1..)
                .ok_or(SignatureError::MalformedTransaction)?,
        )?;
        if items.len() != 9 {
            return Err(SignatureError::MalformedTransaction);
        }
        if item_u64(items.first().ok_or(SignatureError::MalformedTransaction)?)? != chain_id {
            return Err(SignatureError::ChainMismatch);
        }
        let signature = sign_hash(key, &hash)?;
        let mut out = vec![EIP_1559_TYPE];
        out.extend_from_slice(&rlp_list(
            &items,
            &[
                &u8::from(signature.parity),
                &trimmed(&signature.r),
                &trimmed(&signature.s),
            ],
        ));
        Ok(out)
    } else if first >= 0xc0 {
        let items = list_items(unsigned)?;
        // Without the three trailing EIP-155 fields the signature would not commit to a chain.
        if items.len() != 9 {
            return Err(SignatureError::UnsupportedTransaction);
        }
        let (fields, replay) = items.split_at(6);
        let [encoded_chain, zero_r, zero_s] = replay else {
            return Err(SignatureError::MalformedTransaction);
        };
        if item_u64(encoded_chain)? != chain_id {
            return Err(SignatureError::ChainMismatch);
        }
        if *zero_r != [0x80] || *zero_s != [0x80] {
            return Err(SignatureError::MalformedTransaction);
        }
        let signature = sign_hash(key, &hash)?;
        let v = chain_id
            .checked_mul(2)
            .and_then(|doubled| doubled.checked_add(35 + u64::from(signature.parity)))
            .ok_or(SignatureError::MalformedTransaction)?;
        Ok(rlp_list(
            fields,
            &[&v, &trimmed(&signature.r), &trimmed(&signature.s)],
        ))
    } else {
        Err(SignatureError::UnsupportedTransaction)
    }
}

/// Only for tests: recovers the signer of a hash.
#[cfg(test)]
pub(crate) fn recover(
    hash: &[u8; 32],
    r: &[u8; 32],
    s: &[u8; 32],
    parity: bool,
) -> Option<Address> {
    use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
    let signature = Signature::from_scalars(*r, *s).ok()?;
    let id = RecoveryId::from_byte(u8::from(parity))?;
    let key = VerifyingKey::recover_from_prehash(hash, &signature, id).ok()?;
    let point = key.to_sec1_point(false);
    Some(Address::from_word(keccak256(point.as_bytes().get(1..)?)))
}

#[cfg(test)]
mod tests {
    use alloy_primitives::hex;
    use alloy_rlp::{Encodable, Header};

    use super::*;

    /// The EIP-155 specification's example key.
    const EIP155_KEY: [u8; 32] = [0x46; 32];
    /// The same example's unsigned transaction: nonce 9, 20 gwei, gas 21000, 1 ETH to
    /// 0x3535...35, chain 1.
    const EIP155_UNSIGNED: &[u8] = &hex!(
        "ec098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a764000080018080"
    );
    /// Hardhat's well-known first development key.
    const DEV_KEY: [u8; 32] =
        hex!("ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");

    fn u256_hex(value: &str) -> [u8; 32] {
        alloy_primitives::U256::from_str_radix(value, 10)
            .unwrap()
            .to_be_bytes::<32>()
    }

    #[test]
    fn eip155_specification_example_signs_to_the_published_values() {
        let signed = sign_transaction(&EIP155_KEY, 1, EIP155_UNSIGNED).unwrap();
        let items = list_items(&signed).unwrap();
        assert_eq!(items.len(), 9);
        assert_eq!(*items.get(6).unwrap(), [0x25]);
        let r = u256_hex(
            "18515461264373351373200002665853028612451056578545711640558177340181847433846",
        );
        let s = u256_hex(
            "46948507304638947509940763649030358759909902576025900602547168820602576006531",
        );
        let mut expected_r = Vec::new();
        trimmed(&r).encode(&mut expected_r);
        let mut expected_s = Vec::new();
        trimmed(&s).encode(&mut expected_s);
        assert_eq!(*items.get(7).unwrap(), expected_r.as_slice());
        assert_eq!(*items.get(8).unwrap(), expected_s.as_slice());
        assert_eq!(
            keccak256(EIP155_UNSIGNED).0,
            hex!("daf5a779ae972f972197303d7b574746c7ef83eadac0f2791ad23db92e4c8e53")
        );
    }

    #[test]
    fn legacy_signature_recovers_to_the_signer_on_other_chains() {
        for chain_id in [1u64, 137, 11_155_111, 421_614, 11_155_420] {
            let mut unsigned_items = Vec::new();
            for field in [
                &[0x09u8][..],
                &[0x85, 4, 168, 23, 200, 0],
                &[0x82, 0x52, 0x08],
            ] {
                unsigned_items.extend_from_slice(field);
            }
            unsigned_items.push(0x80);
            unsigned_items.push(0x80);
            unsigned_items.push(0x80);
            chain_id.encode(&mut unsigned_items);
            unsigned_items.extend_from_slice(&[0x80, 0x80]);
            let mut unsigned = Vec::new();
            Header {
                list: true,
                payload_length: unsigned_items.len(),
            }
            .encode(&mut unsigned);
            unsigned.extend_from_slice(&unsigned_items);

            let signed = sign_transaction(&DEV_KEY, chain_id, &unsigned).unwrap();
            let items = list_items(&signed).unwrap();
            let v = item_u64(items.get(6).unwrap()).unwrap();
            assert!(v == chain_id * 2 + 35 || v == chain_id * 2 + 36, "v = {v}");
            let mut r = [0u8; 32];
            let mut s = [0u8; 32];
            fill_from_item(items.get(7).unwrap(), &mut r);
            fill_from_item(items.get(8).unwrap(), &mut s);
            let recovered = recover(&keccak256(&unsigned).0, &r, &s, v.is_multiple_of(2)).unwrap();
            assert_eq!(recovered, address_of(&DEV_KEY).unwrap());
        }
    }

    fn fill_from_item(item: &[u8], out: &mut [u8; 32]) {
        let mut buffer = item;
        let header = Header::decode(&mut buffer).unwrap();
        let payload = buffer.get(..header.payload_length).unwrap();
        out.get_mut(32 - payload.len()..)
            .unwrap()
            .copy_from_slice(payload);
    }

    fn eip1559_unsigned(chain_id: u64) -> Vec<u8> {
        let mut fields = Vec::new();
        chain_id.encode(&mut fields);
        7u64.encode(&mut fields); // nonce
        1_000_000_000u64.encode(&mut fields); // priority fee
        30_000_000_000u64.encode(&mut fields); // max fee
        21_000u64.encode(&mut fields); // gas limit
        fields.extend_from_slice(&hex!("94d8da6bf26964af9d7eed9e03e53415d37aa96045"));
        10u64.pow(16).encode(&mut fields); // value
        fields.push(0x80); // data
        fields.push(0xc0); // access list
        let mut out = vec![0x02];
        Header {
            list: true,
            payload_length: fields.len(),
        }
        .encode(&mut out);
        out.extend_from_slice(&fields);
        out
    }

    #[test]
    fn eip1559_signature_recovers_to_the_signer_and_keeps_the_fields() {
        for chain_id in [1u64, 8453, 84532] {
            let unsigned = eip1559_unsigned(chain_id);
            let signed = sign_transaction(&DEV_KEY, chain_id, &unsigned).unwrap();
            assert_eq!(signed.first(), Some(&0x02));
            let items = list_items(signed.get(1..).unwrap()).unwrap();
            let unsigned_items = list_items(unsigned.get(1..).unwrap()).unwrap();
            assert_eq!(items.len(), 12);
            assert_eq!(items.get(..9), unsigned_items.get(..9));
            let parity = *items.get(9).unwrap() == [0x01];
            let mut r = [0u8; 32];
            let mut s = [0u8; 32];
            fill_from_item(items.get(10).unwrap(), &mut r);
            fill_from_item(items.get(11).unwrap(), &mut s);
            assert!(s <= HALF_ORDER, "s must be in the lower half");
            let recovered = recover(&keccak256(&unsigned).0, &r, &s, parity).unwrap();
            assert_eq!(recovered, address_of(&DEV_KEY).unwrap());
        }
    }

    const HALF_ORDER: [u8; 32] =
        hex!("7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0");

    #[test]
    fn signing_is_deterministic() {
        let unsigned = eip1559_unsigned(1);
        assert_eq!(
            sign_transaction(&DEV_KEY, 1, &unsigned).unwrap(),
            sign_transaction(&DEV_KEY, 1, &unsigned).unwrap()
        );
    }

    #[test]
    fn a_transaction_for_another_chain_is_refused() {
        assert_eq!(
            sign_transaction(&DEV_KEY, 5, &eip1559_unsigned(1)),
            Err(SignatureError::ChainMismatch)
        );
        assert_eq!(
            sign_transaction(&EIP155_KEY, 137, EIP155_UNSIGNED),
            Err(SignatureError::ChainMismatch)
        );
    }

    #[test]
    fn other_encodings_are_refused() {
        // EIP-2930, EIP-4844 and EIP-7702 transactions, and a pre-EIP-155 legacy transaction.
        for first in [0x01u8, 0x03, 0x04] {
            let mut tx = eip1559_unsigned(1);
            tx[0] = first;
            assert_eq!(
                sign_transaction(&DEV_KEY, 1, &tx),
                Err(SignatureError::UnsupportedTransaction)
            );
        }
        let pre_155 = hex!(
            "e9098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a764000080"
        );
        assert_eq!(
            sign_transaction(&DEV_KEY, 1, &pre_155),
            Err(SignatureError::UnsupportedTransaction)
        );
        assert_eq!(
            sign_transaction(&DEV_KEY, 1, &[]),
            Err(SignatureError::MalformedTransaction)
        );
    }

    #[test]
    fn malformed_encodings_are_refused() {
        let mut trailing = eip1559_unsigned(1);
        trailing.push(0x00);
        let mut short = eip1559_unsigned(1);
        short.truncate(short.len() - 1);
        let mut legacy_trailing = EIP155_UNSIGNED.to_vec();
        legacy_trailing.push(0x00);
        let mut nonzero_placeholder = EIP155_UNSIGNED.to_vec();
        *nonzero_placeholder.last_mut().unwrap() = 0x01;
        for bad in [trailing, short] {
            assert_eq!(
                sign_transaction(&DEV_KEY, 1, &bad),
                Err(SignatureError::MalformedTransaction)
            );
        }
        for bad in [legacy_trailing, nonzero_placeholder] {
            assert_eq!(
                sign_transaction(&EIP155_KEY, 1, &bad),
                Err(SignatureError::MalformedTransaction)
            );
        }
    }

    #[test]
    fn personal_sign_matches_the_published_vector() {
        // From the web3.js documentation for `sign`.
        let key = hex!("4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318");
        let signature = sign_personal_message(&key, b"Some data").unwrap();
        assert_eq!(
            signature,
            hex!(
                "b91467e570a6466aa9e9876cbcd013baba02900b8979d43fe208a4a4f339f5fd6007e74cd82e037b800186422fc2da167c747ef045e5d18a5f5d4300f8e1a0291c"
            )
        );
        assert_eq!(
            address_of(&key).unwrap().to_checksum(None),
            "0x2c7536E3605D9C16a7a3D7b1898e529396a65c23"
        );
    }

    #[test]
    fn personal_sign_prefix_covers_the_byte_length() {
        // Multi-byte characters: the prefix counts bytes, not characters.
        let message = "héllo wörld".as_bytes();
        let signature = sign_personal_message(&DEV_KEY, message).unwrap();
        let mut prefixed = format!("\x19Ethereum Signed Message:\n{}", message.len()).into_bytes();
        prefixed.extend_from_slice(message);
        let r: [u8; 32] = signature[..32].try_into().unwrap();
        let s: [u8; 32] = signature[32..64].try_into().unwrap();
        let recovered = recover(&keccak256(&prefixed).0, &r, &s, signature[64] == 28).unwrap();
        assert_eq!(recovered, address_of(&DEV_KEY).unwrap());
        assert!(matches!(signature[64], 27 | 28));
    }

    #[test]
    fn invalid_keys_are_rejected() {
        assert_eq!(address_of(&[0u8; 32]), Err(KeyError::InvalidKey));
        assert_eq!(address_of(&[0xff; 32]), Err(KeyError::InvalidKey));
    }

    #[test]
    fn dev_key_has_the_known_address() {
        assert_eq!(
            address_of(&DEV_KEY).unwrap().to_checksum(None),
            "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
        );
    }
}
