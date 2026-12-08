//! Links that open the app: `vigil://<route>?..` and `https://<verified host>/<route>?..`.
//!
//! There are exactly two routes, a WalletConnect pairing handoff and a send prefill, and
//! neither can change a setting. The backend URL, RPC URLs, the server trust anchor and
//! every other setting are only changed in the app's own settings flow, so a link that
//! tries to carry one is rejected rather than ignored.

use alloy_primitives::{Address, U256};
use zeroize::Zeroizing;

use super::address::{self, AddressError, Target};
use super::uri::{self, Param, QueryError};
use super::walletconnect::{self, PairingError, PairingUri};

pub const MAX_LINK_LEN: usize = 2048;
const MAX_PARAMS: usize = 8;
const MAX_HOST_LEN: usize = 253;
const MAX_HOST_LABEL_LEN: usize = 63;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum DeepLinkError {
    #[error("the link is too long")]
    TooLong,
    #[error("the link contains spaces, control characters or a fragment")]
    InvalidCharacter,
    #[error("the link is not a Vigil link")]
    UnsupportedScheme,
    #[error("the link does not come from Vigil's verified domain")]
    UnverifiedHost,
    #[error("the link does not lead anywhere in Vigil")]
    UnknownRoute,
    #[error("the link's parameters are malformed")]
    MalformedQuery,
    #[error("a parameter is not correctly percent-encoded")]
    InvalidPercentEncoding,
    #[error("the link has too many parameters")]
    TooManyParameters,
    #[error("the link has a parameter that does not belong in it")]
    UnexpectedParameter,
    #[error("the parameter {0} appears more than once")]
    DuplicateParameter(&'static str),
    #[error("the link is missing {0}")]
    MissingParameter(&'static str),
    #[error("the parameter {0} is not valid")]
    InvalidParameter(&'static str),
    #[error("the recipient is not valid: {0}")]
    InvalidRecipient(AddressError),
    #[error("the WalletConnect link is not valid: {0}")]
    InvalidPairing(PairingError),
    #[error("the verified link host is not a plain lowercase hostname")]
    InvalidVerifiedHost,
}

impl From<QueryError> for DeepLinkError {
    fn from(error: QueryError) -> Self {
        match error {
            QueryError::Malformed => Self::MalformedQuery,
            QueryError::TooManyParameters => Self::TooManyParameters,
            QueryError::PercentEncoding => Self::InvalidPercentEncoding,
        }
    }
}

/// The domain whose https links the operating system has verified as belonging to the
/// app. It comes from the build, never from a link.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedHost(String);

impl VerifiedHost {
    /// A lowercase DNS name with at least two labels and no port, user info or trailing dot.
    pub fn new(host: &str) -> Result<Self, DeepLinkError> {
        let label_ok = |label: &str| {
            !label.is_empty()
                && label.len() <= MAX_HOST_LABEL_LEN
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        };
        let valid =
            host.len() <= MAX_HOST_LEN && host.contains('.') && host.split('.').all(label_ok);
        valid
            .then(|| Self(host.to_owned()))
            .ok_or(DeepLinkError::InvalidVerifiedHost)
    }
}

#[derive(Debug)]
pub enum DeepLink {
    /// Hand a `wc:` pairing URI to the WalletConnect flow, which still asks the user to
    /// approve the session.
    WalletConnectPairing(PairingUri),
    /// Open the send screen with these fields filled in. Nothing is sent without review.
    SendPrefill(SendPrefill),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendPrefill {
    pub to: Target,
    pub chain_id: Option<u64>,
    /// ERC-20 contract to send; `None` means the chain's native currency.
    pub token: Option<Address>,
    /// In the token's base units, so no decimals are needed to read it.
    pub amount: Option<U256>,
}

enum Route {
    WalletConnect,
    Send,
}

pub fn parse(input: &str, verified_host: &VerifiedHost) -> Result<DeepLink, DeepLinkError> {
    if input.len() > MAX_LINK_LEN {
        return Err(DeepLinkError::TooLong);
    }
    if uri::has_forbidden_chars(input) {
        return Err(DeepLinkError::InvalidCharacter);
    }
    let (route, query) = split_route(input, verified_host)?;
    let params = match query {
        Some(query) => uri::parse_query(query, MAX_PARAMS)?,
        None => Vec::new(),
    };
    match route {
        Route::WalletConnect => pairing(params),
        Route::Send => send_prefill(params),
    }
}

fn split_route<'a>(
    input: &'a str,
    verified_host: &VerifiedHost,
) -> Result<(Route, Option<&'a str>), DeepLinkError> {
    let path = if let Some(rest) = uri::strip_scheme(input, "vigil") {
        rest.strip_prefix("//")
            .ok_or(DeepLinkError::UnsupportedScheme)?
    } else if let Some(rest) = uri::strip_scheme(input, "https") {
        let rest = rest
            .strip_prefix("//")
            .ok_or(DeepLinkError::UnsupportedScheme)?;
        let host_end = rest.find(['/', '?']).unwrap_or(rest.len());
        let (host, path) = rest.split_at_checked(host_end).unwrap_or((rest, ""));
        if !host.eq_ignore_ascii_case(&verified_host.0) {
            return Err(DeepLinkError::UnverifiedHost);
        }
        path.strip_prefix('/').ok_or(DeepLinkError::UnknownRoute)?
    } else {
        return Err(DeepLinkError::UnsupportedScheme);
    };
    let (route, query) = uri::split_query(path);
    let route = match route {
        "wc" => Route::WalletConnect,
        "send" => Route::Send,
        _ => return Err(DeepLinkError::UnknownRoute),
    };
    Ok((route, query))
}

fn pairing(params: Vec<Param<'_>>) -> Result<DeepLink, DeepLinkError> {
    let mut pairing_uri = None;
    for Param { key, value } in params {
        // The decoded value holds the pairing key in hex.
        let value = Zeroizing::new(value);
        match key {
            "uri" if pairing_uri.is_some() => {
                return Err(DeepLinkError::DuplicateParameter("uri"));
            }
            "uri" => pairing_uri = Some(value),
            _ => return Err(DeepLinkError::UnexpectedParameter),
        }
    }
    let pairing_uri = pairing_uri.ok_or(DeepLinkError::MissingParameter("uri"))?;
    walletconnect::parse(&pairing_uri)
        .map(DeepLink::WalletConnectPairing)
        .map_err(DeepLinkError::InvalidPairing)
}

fn send_prefill(params: Vec<Param<'_>>) -> Result<DeepLink, DeepLinkError> {
    let mut to = None;
    let mut chain_id = None;
    let mut token = None;
    let mut amount = None;
    for Param { key, value } in params {
        match key {
            "to" => set_once(&mut to, "to", || {
                address::parse_target(&value).map_err(DeepLinkError::InvalidRecipient)
            })?,
            "chainId" => set_once(&mut chain_id, "chainId", || {
                uri::parse_chain_id(&value).ok_or(DeepLinkError::InvalidParameter("chainId"))
            })?,
            "token" => set_once(&mut token, "token", || {
                address::parse_address(&value).map_err(|_| DeepLinkError::InvalidParameter("token"))
            })?,
            "amount" => set_once(&mut amount, "amount", || {
                uri::parse_base_units(&value).map_err(|_| DeepLinkError::InvalidParameter("amount"))
            })?,
            _ => return Err(DeepLinkError::UnexpectedParameter),
        }
    }
    Ok(DeepLink::SendPrefill(SendPrefill {
        to: to.ok_or(DeepLinkError::MissingParameter("to"))?,
        chain_id,
        token,
        amount,
    }))
}

fn set_once<T>(
    slot: &mut Option<T>,
    name: &'static str,
    parse: impl FnOnce() -> Result<T, DeepLinkError>,
) -> Result<(), DeepLinkError> {
    if slot.is_some() {
        return Err(DeepLinkError::DuplicateParameter(name));
    }
    *slot = Some(parse()?);
    Ok(())
}
