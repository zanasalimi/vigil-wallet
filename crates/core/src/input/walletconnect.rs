//! WalletConnect v2 pairing URIs:
//! `wc:<topic>@2?relay-protocol=..&symKey=..[&expiryTimestamp=..][&methods=..][&relay-data=..]`.
//!
//! Version 1 is refused: its bridge servers are shut down and its URIs name an arbitrary
//! bridge URL to connect to.

use std::fmt;

use zeroize::{Zeroize, Zeroizing};

use super::uri::{self, Param, QueryError};

pub const MAX_PAIRING_URI_LEN: usize = 1024;
const MAX_PARAMS: usize = 16;
const MAX_RELAY_PROTOCOL_LEN: usize = 32;
const MAX_RELAY_DATA_LEN: usize = 512;
const MAX_METHOD_GROUPS: usize = 8;
const MAX_METHODS_PER_GROUP: usize = 16;
const MAX_METHOD_LEN: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum PairingError {
    #[error("the pairing link is too long")]
    TooLong,
    #[error("the pairing link contains spaces, control characters or a fragment")]
    InvalidCharacter,
    #[error("not a WalletConnect pairing link")]
    NotPairingUri,
    #[error("only WalletConnect version 2 is supported; ask the app for a new connection link")]
    UnsupportedVersion,
    #[error("the pairing topic is not valid")]
    InvalidTopic,
    #[error("the pairing key is not valid")]
    InvalidSymKey,
    #[error("the pairing link is missing {0}")]
    MissingParameter(&'static str),
    #[error("the parameter {0} appears more than once")]
    DuplicateParameter(&'static str),
    #[error("the parameter {0} is not valid")]
    InvalidParameter(&'static str),
    #[error("the parameters are malformed")]
    MalformedQuery,
    #[error("a parameter is not correctly percent-encoded")]
    InvalidPercentEncoding,
    #[error("the pairing link has too many parameters")]
    TooManyParameters,
}

impl From<QueryError> for PairingError {
    fn from(error: QueryError) -> Self {
        match error {
            QueryError::Malformed => Self::MalformedQuery,
            QueryError::TooManyParameters => Self::TooManyParameters,
            QueryError::PercentEncoding => Self::InvalidPercentEncoding,
        }
    }
}

/// The symmetric key that encrypts the pairing. Wiped on drop and never printed.
pub struct SymKey([u8; 32]);

impl SymKey {
    pub fn expose_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

impl Drop for SymKey {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

impl fmt::Debug for SymKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SymKey(<redacted>)")
    }
}

#[derive(Debug)]
pub struct PairingUri {
    pub topic: [u8; 32],
    pub sym_key: SymKey,
    pub relay_protocol: String,
    pub relay_data: Option<String>,
    pub expiry_timestamp: Option<u64>,
    /// Groups of JSON-RPC methods the dapp intends to use, as announced. Informational
    /// only; what is actually requested is checked when it arrives.
    pub methods: Vec<Vec<String>>,
}

impl PairingUri {
    /// A pairing without an expiry never expires by this check; the relay enforces its
    /// own lifetime.
    pub fn is_expired_at(&self, now_unix: u64) -> bool {
        self.expiry_timestamp
            .is_some_and(|expiry| now_unix >= expiry)
    }
}

pub fn parse(input: &str) -> Result<PairingUri, PairingError> {
    if input.len() > MAX_PAIRING_URI_LEN {
        return Err(PairingError::TooLong);
    }
    if uri::has_forbidden_chars(input) {
        return Err(PairingError::InvalidCharacter);
    }
    let rest = uri::strip_scheme(input, "wc")
        .filter(|rest| !rest.starts_with('/'))
        .ok_or(PairingError::NotPairingUri)?;
    let (path, query) = uri::split_query(rest);
    let (raw_topic, version) = path
        .split_once('@')
        .ok_or(PairingError::UnsupportedVersion)?;
    if version != "2" {
        return Err(PairingError::UnsupportedVersion);
    }
    let mut topic = [0u8; 32];
    if !uri::decode_hex_32(raw_topic, &mut topic) {
        return Err(PairingError::InvalidTopic);
    }
    let params = match query {
        Some(query) => uri::parse_query(query, MAX_PARAMS)?,
        None => Vec::new(),
    };

    let mut sym_key = None;
    let mut relay_protocol = None;
    let mut relay_data = None;
    let mut expiry_timestamp = None;
    let mut methods = None;
    for Param { key, value } in params {
        let value = Zeroizing::new(value);
        match key {
            "symKey" => set_once(&mut sym_key, "symKey", || parse_sym_key(&value))?,
            "relay-protocol" => set_once(&mut relay_protocol, "relay-protocol", || {
                parse_relay_protocol(&value)
            })?,
            "relay-data" => set_once(&mut relay_data, "relay-data", || parse_relay_data(&value))?,
            "expiryTimestamp" => set_once(&mut expiry_timestamp, "expiryTimestamp", || {
                uri::parse_u64(&value).ok_or(PairingError::InvalidParameter("expiryTimestamp"))
            })?,
            "methods" => set_once(&mut methods, "methods", || parse_methods(&value))?,
            // WalletConnect has added parameters over time. Unknown ones carry nothing
            // this wallet acts on, so they are ignored instead of breaking pairing with
            // newer dapps.
            _ => {}
        }
    }

    Ok(PairingUri {
        topic,
        sym_key: sym_key.ok_or(PairingError::MissingParameter("symKey"))?,
        relay_protocol: relay_protocol.ok_or(PairingError::MissingParameter("relay-protocol"))?,
        relay_data,
        expiry_timestamp,
        methods: methods.unwrap_or_default(),
    })
}

fn set_once<T>(
    slot: &mut Option<T>,
    name: &'static str,
    parse: impl FnOnce() -> Result<T, PairingError>,
) -> Result<(), PairingError> {
    if slot.is_some() {
        return Err(PairingError::DuplicateParameter(name));
    }
    *slot = Some(parse()?);
    Ok(())
}

fn parse_sym_key(raw: &str) -> Result<SymKey, PairingError> {
    let mut key = SymKey([0u8; 32]);
    if uri::decode_hex_32(raw, &mut key.0) {
        Ok(key)
    } else {
        Err(PairingError::InvalidSymKey)
    }
}

fn parse_relay_protocol(raw: &str) -> Result<String, PairingError> {
    let valid = !raw.is_empty()
        && raw.len() <= MAX_RELAY_PROTOCOL_LEN
        && raw
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    valid
        .then(|| raw.to_owned())
        .ok_or(PairingError::InvalidParameter("relay-protocol"))
}

fn parse_relay_data(raw: &str) -> Result<String, PairingError> {
    let valid = !raw.is_empty()
        && raw.len() <= MAX_RELAY_DATA_LEN
        && raw.bytes().all(|b| b.is_ascii_graphic());
    valid
        .then(|| raw.to_owned())
        .ok_or(PairingError::InvalidParameter("relay-data"))
}

/// `[a,b],[c]`: comma-separated groups in brackets, each a comma-separated list of names.
fn parse_methods(raw: &str) -> Result<Vec<Vec<String>>, PairingError> {
    let invalid = PairingError::InvalidParameter("methods");
    let inner = raw
        .strip_prefix('[')
        .and_then(|r| r.strip_suffix(']'))
        .ok_or(invalid)?;
    if inner.split("],[").count() > MAX_METHOD_GROUPS {
        return Err(invalid);
    }
    inner
        .split("],[")
        .map(|group| {
            if group.split(',').count() > MAX_METHODS_PER_GROUP {
                return Err(invalid);
            }
            group
                .split(',')
                .map(|method| {
                    let valid = !method.is_empty()
                        && method.len() <= MAX_METHOD_LEN
                        && method
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b == b'_');
                    valid.then(|| method.to_owned()).ok_or(invalid)
                })
                .collect()
        })
        .collect()
}
