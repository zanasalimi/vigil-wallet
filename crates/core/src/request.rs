//! Anonymous request protection shared by the app and the server: the canonical request
//! string, the hash that binds a signed response to it, and the proof of work.

use sha2::{Digest as _, Sha256};

/// Highest proof-of-work difficulty either side accepts.
pub const MAX_DIFFICULTY: u8 = 24;
/// `Vigil-Nonce` is 16 random bytes in unpadded base64url.
pub const NONCE_LEN: usize = 22;
/// `Vigil-Pow` is 8 bytes.
pub const POW_LEN: usize = 8;

const REQUEST_TAG: &str = "VIGIL-REQUEST-V1";
const POW_TAG: &[u8] = b"VIGIL-POW-V1\n";

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum RequestError {
    #[error("the origin is not a lowercase scheme://host[:port]")]
    InvalidOrigin,
    #[error("the method is not supported")]
    InvalidMethod,
    #[error("the path is not printable ASCII starting with a slash")]
    InvalidPath,
    #[error("the query is not printable ASCII")]
    InvalidQuery,
    #[error("the nonce is not 16 bytes of unpadded base64url")]
    InvalidNonce,
    #[error("the difficulty is above the maximum")]
    DifficultyTooHigh,
    #[error("the system could not provide random bytes")]
    Randomness,
}

/// What the canonical request is built from. The nonce is the header value as sent.
#[derive(Debug, Clone, Copy)]
pub struct RequestParts<'a> {
    pub origin: &'a str,
    pub method: &'a str,
    pub path: &'a str,
    pub query: &'a str,
    pub timestamp: u64,
    pub nonce: &'a str,
    pub body: &'a [u8],
}

/// The bytes whose SHA-256 is the request hash.
///
/// # Errors
///
/// The first part that is not in its canonical form.
pub fn canonical_request(parts: &RequestParts<'_>) -> Result<Vec<u8>, RequestError> {
    if !is_canonical_origin(parts.origin) {
        return Err(RequestError::InvalidOrigin);
    }
    if !matches!(parts.method, "GET" | "POST" | "PUT" | "DELETE") {
        return Err(RequestError::InvalidMethod);
    }
    if !parts.path.starts_with('/') || !is_printable(parts.path) {
        return Err(RequestError::InvalidPath);
    }
    if !is_printable(parts.query) {
        return Err(RequestError::InvalidQuery);
    }
    if !is_valid_nonce(parts.nonce) {
        return Err(RequestError::InvalidNonce);
    }
    let body_hash = hex(&Sha256::digest(parts.body));
    Ok([
        REQUEST_TAG,
        parts.origin,
        parts.method,
        parts.path,
        parts.query,
        &parts.timestamp.to_string(),
        parts.nonce,
        &body_hash,
    ]
    .join("\n")
    .into_bytes())
}

/// # Errors
///
/// As [`canonical_request`].
pub fn request_hash(parts: &RequestParts<'_>) -> Result<[u8; 32], RequestError> {
    Ok(Sha256::digest(canonical_request(parts)?).into())
}

/// A fresh `Vigil-Nonce` from the operating system's random source.
///
/// # Errors
///
/// `Randomness` when the system cannot provide random bytes.
pub fn new_nonce() -> Result<String, RequestError> {
    use base64::Engine as _;
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| RequestError::Randomness)?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

/// Whether `nonce` decodes to exactly 16 bytes, in the canonical unpadded form.
#[must_use]
pub fn is_valid_nonce(nonce: &str) -> bool {
    // 22 characters carry 132 bits for 128, so the last one must leave its low 4 bits zero;
    // otherwise two spellings would name one nonce and slip past a replay check.
    nonce.len() == NONCE_LEN
        && nonce.bytes().all(is_base64url)
        && nonce
            .bytes()
            .last()
            .and_then(base64url_value)
            .is_some_and(|last| last & 0b1111 == 0)
}

/// Decodes a `Vigil-Pow` value, `None` unless it is canonical base64url of 8 bytes.
#[must_use]
pub fn decode_pow(value: &str) -> Option<[u8; POW_LEN]> {
    // 8 bytes are 11 characters, the last carrying 2 spare bits that must be zero.
    if value.len() != 11 || !value.bytes().all(is_base64url) {
        return None;
    }
    if value.bytes().last().and_then(base64url_value)? & 0b11 != 0 {
        return None;
    }
    let mut out = [0_u8; POW_LEN];
    let mut acc: u32 = 0;
    let mut bits = 0_u32;
    let mut index = 0;
    for value in value.bytes().filter_map(base64url_value) {
        acc = (acc << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            *out.get_mut(index)? = u8::try_from((acc >> bits) & 0xff).ok()?;
            index += 1;
            acc &= (1 << bits) - 1;
        }
    }
    (index == POW_LEN).then_some(out)
}

/// Encodes a proof of work for the `Vigil-Pow` header.
#[must_use]
pub fn encode_pow(pow: &[u8; POW_LEN]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(11);
    let mut acc: u32 = 0;
    let mut bits = 0_u32;
    for byte in pow {
        acc = (acc << 8) | u32::from(*byte);
        bits += 8;
        while bits >= 6 {
            bits -= 6;
            out.push(char::from(
                ALPHABET
                    .get(usize::try_from((acc >> bits) & 0x3f).unwrap_or(0))
                    .copied()
                    .unwrap_or(b'A'),
            ));
            acc &= (1 << bits) - 1;
        }
    }
    if bits > 0 {
        let index = usize::try_from((acc << (6 - bits)) & 0x3f).unwrap_or(0);
        out.push(char::from(ALPHABET.get(index).copied().unwrap_or(b'A')));
    }
    out
}

/// Whether the proof of work reaches `difficulty` leading zero bits for this request.
#[must_use]
pub fn verify_pow(request_hash: &[u8; 32], pow: &[u8; POW_LEN], difficulty: u8) -> bool {
    difficulty <= MAX_DIFFICULTY && leading_zero_bits(&pow_digest(request_hash, pow)) >= difficulty
}

/// Finds a proof of work by counting upwards from zero.
///
/// # Errors
///
/// `DifficultyTooHigh` above [`MAX_DIFFICULTY`], so a hostile server cannot make a phone
/// grind for hours.
pub fn solve_pow(request_hash: &[u8; 32], difficulty: u8) -> Result<[u8; POW_LEN], RequestError> {
    if difficulty > MAX_DIFFICULTY {
        return Err(RequestError::DifficultyTooHigh);
    }
    // The tag and request hash are the same for every attempt, so absorb them once.
    let prefix = Sha256::new()
        .chain_update(POW_TAG)
        .chain_update(request_hash);
    let mut counter: u64 = 0;
    loop {
        let pow = counter.to_be_bytes();
        let digest: [u8; 32] = prefix.clone().chain_update(pow).finalize().into();
        if leading_zero_bits(&digest) >= difficulty {
            return Ok(pow);
        }
        counter = counter.wrapping_add(1);
    }
}

fn pow_digest(request_hash: &[u8; 32], pow: &[u8; POW_LEN]) -> [u8; 32] {
    Sha256::new()
        .chain_update(POW_TAG)
        .chain_update(request_hash)
        .chain_update(pow)
        .finalize()
        .into()
}

fn leading_zero_bits(digest: &[u8; 32]) -> u8 {
    let mut bits = 0_u32;
    for byte in digest {
        bits += byte.leading_zeros();
        if *byte != 0 {
            break;
        }
    }
    u8::try_from(bits).unwrap_or(u8::MAX)
}

fn is_printable(text: &str) -> bool {
    text.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

fn is_base64url(byte: u8) -> bool {
    base64url_value(byte).is_some()
}

fn base64url_value(byte: u8) -> Option<u8> {
    Some(match byte {
        b'A'..=b'Z' => byte - b'A',
        b'a'..=b'z' => byte - b'a' + 26,
        b'0'..=b'9' => byte - b'0' + 52,
        b'-' => 62,
        b'_' => 63,
        _ => return None,
    })
}

/// Whether `origin` is a lowercase `scheme://host[:port]` with the default port omitted.
#[must_use]
pub fn is_canonical_origin(origin: &str) -> bool {
    let Some((scheme, authority)) = origin.split_once("://") else {
        return false;
    };
    let default_port = match scheme {
        "https" => "443",
        "http" => "80",
        _ => return false,
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) if !host.ends_with(']') || host.starts_with('[') => (host, Some(port)),
        _ => (authority, None),
    };
    let host_ok = !host.is_empty()
        && !host.starts_with(['.', '-'])
        && !host.ends_with(['.', '-'])
        && host
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-');
    let ipv6_ok = host.len() > 2
        && host.starts_with('[')
        && host.ends_with(']')
        && host.get(1..host.len() - 1).is_some_and(|inner| {
            inner
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase() || b == b':' || b == b'.')
        });
    if !(host_ok || ipv6_ok) {
        return false;
    }
    match port {
        None => true,
        Some(port) => {
            port != default_port
                && !port.starts_with('0')
                && port.parse::<u16>().is_ok_and(|p| p != 0)
        }
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NONCE: &str = "AAAAAAAAAAAAAAAAAAAAAA";

    fn parts<'a>() -> RequestParts<'a> {
        RequestParts {
            origin: "https://api.example.org",
            method: "POST",
            path: "/v1/approvals",
            query: "",
            timestamp: 1_765_188_000,
            nonce: NONCE,
            body: b"{}",
        }
    }

    #[test]
    fn a_new_nonce_is_canonical_and_different_each_time() {
        let first = new_nonce().unwrap();
        assert!(is_valid_nonce(&first));
        assert_ne!(first, new_nonce().unwrap());
    }

    #[test]
    fn canonical_request_matches_the_contract_layout() {
        let canonical = canonical_request(&parts()).unwrap();
        let expected = format!(
            "VIGIL-REQUEST-V1\nhttps://api.example.org\nPOST\n/v1/approvals\n\n1765188000\n{NONCE}\n{}",
            "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"
        );
        assert_eq!(String::from_utf8(canonical).unwrap(), expected);
    }

    #[test]
    fn every_part_changes_the_hash() {
        let base = request_hash(&parts()).unwrap();
        let variants = [
            RequestParts {
                origin: "https://other.example.org",
                ..parts()
            },
            RequestParts {
                method: "GET",
                ..parts()
            },
            RequestParts {
                path: "/v1/flags",
                ..parts()
            },
            RequestParts {
                query: "since=1",
                ..parts()
            },
            RequestParts {
                timestamp: 1_765_188_001,
                ..parts()
            },
            RequestParts {
                nonce: "AAAAAAAAAAAAAAAAAAAAAQ",
                ..parts()
            },
            RequestParts {
                body: b"{ }",
                ..parts()
            },
        ];
        for variant in variants {
            assert_ne!(request_hash(&variant).unwrap(), base);
        }
    }

    #[test]
    fn rejects_parts_that_are_not_canonical() {
        let cases = [
            (
                RequestParts {
                    origin: "https://Api.example.org",
                    ..parts()
                },
                RequestError::InvalidOrigin,
            ),
            (
                RequestParts {
                    origin: "https://api.example.org:443",
                    ..parts()
                },
                RequestError::InvalidOrigin,
            ),
            (
                RequestParts {
                    origin: "https://api.example.org/",
                    ..parts()
                },
                RequestError::InvalidOrigin,
            ),
            (
                RequestParts {
                    origin: "ftp://api.example.org",
                    ..parts()
                },
                RequestError::InvalidOrigin,
            ),
            (
                RequestParts {
                    method: "post",
                    ..parts()
                },
                RequestError::InvalidMethod,
            ),
            (
                RequestParts {
                    path: "v1/flags",
                    ..parts()
                },
                RequestError::InvalidPath,
            ),
            (
                RequestParts {
                    path: "/v1/fl ags",
                    ..parts()
                },
                RequestError::InvalidPath,
            ),
            (
                RequestParts {
                    query: "a=\u{e9}",
                    ..parts()
                },
                RequestError::InvalidQuery,
            ),
            (
                RequestParts {
                    nonce: "short",
                    ..parts()
                },
                RequestError::InvalidNonce,
            ),
            // Same 16 bytes as NONCE, spelled with spare bits set.
            (
                RequestParts {
                    nonce: "AAAAAAAAAAAAAAAAAAAAAB",
                    ..parts()
                },
                RequestError::InvalidNonce,
            ),
        ];
        for (case, error) in cases {
            assert_eq!(canonical_request(&case), Err(error));
        }
        let with_port = RequestParts {
            origin: "http://127.0.0.1:8080",
            ..parts()
        };
        assert!(canonical_request(&with_port).is_ok());
    }

    #[test]
    fn solved_proofs_verify_and_a_harder_target_can_fail() {
        let hash = request_hash(&parts()).unwrap();
        let pow = solve_pow(&hash, 12).unwrap();
        assert!(verify_pow(&hash, &pow, 12));
        assert!(verify_pow(&hash, &pow, 0));
        let other = request_hash(&RequestParts {
            path: "/v1/flags",
            ..parts()
        })
        .unwrap();
        // A proof is bound to its request; 2^-12 per attempt makes a chance pass negligible
        // for this fixed input, which the test pins.
        assert!(!verify_pow(&other, &pow, 12));
    }

    #[test]
    fn difficulty_is_capped() {
        let hash = [7_u8; 32];
        assert_eq!(
            solve_pow(&hash, MAX_DIFFICULTY + 1),
            Err(RequestError::DifficultyTooHigh)
        );
        assert!(!verify_pow(&hash, &[0; POW_LEN], MAX_DIFFICULTY + 1));
    }

    #[test]
    fn leading_zero_bits_counts_across_bytes() {
        let mut digest = [0_u8; 32];
        digest[2] = 0b0001_0000;
        assert_eq!(leading_zero_bits(&digest), 19);
        assert_eq!(leading_zero_bits(&[0; 32]), u8::MAX);
        assert_eq!(leading_zero_bits(&[0xff; 32]), 0);
    }

    #[test]
    fn pow_header_round_trips_and_rejects_other_spellings() {
        let pow = [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef];
        let text = encode_pow(&pow);
        assert_eq!(text.len(), 11);
        assert_eq!(decode_pow(&text), Some(pow));
        assert_eq!(decode_pow("AAAAAAAAAAB"), None);
        assert_eq!(decode_pow("AAAAAAAAAA"), None);
        assert_eq!(decode_pow("AAAAAAAAAA="), None);
        assert_eq!(decode_pow("AAAAAAAAAA+"), None);
    }
}
