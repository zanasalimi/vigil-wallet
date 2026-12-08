//! Recipients written by someone else: a hex address or an ENS name. Names are never
//! resolved here; resolution happens later, where the resolved address is shown next to
//! the name.

use alloy_primitives::Address;

use super::display;

const MAX_ENS_NAME_LEN: usize = 255;
const MAX_ENS_LABEL_LEN: usize = 63;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum AddressError {
    #[error("not a valid address")]
    InvalidAddress,
    #[error(
        "the address has mixed case that does not match its checksum; it may have been altered"
    )]
    ChecksumMismatch,
    #[error("not a valid ENS name")]
    InvalidEnsName,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    Address(Address),
    /// An ENS name as written. It still has to be resolved and shown with its address.
    Ens(EnsName),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnsName(String);

impl EnsName {
    /// Accepts dot-separated labels of lowercase ASCII letters, digits, `-`, `_` or
    /// non-ASCII characters that are visible. Uppercase ASCII is refused so that one name
    /// has one spelling; full ENS normalisation is the resolver's job.
    pub fn parse(name: &str) -> Result<Self, AddressError> {
        let labels_ok = name.split('.').all(|label| {
            !label.is_empty() && label.len() <= MAX_ENS_LABEL_LEN && label.chars().all(is_ens_char)
        });
        if name.len() > MAX_ENS_NAME_LEN || !name.contains('.') || !labels_ok {
            return Err(AddressError::InvalidEnsName);
        }
        Ok(Self(name.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

fn is_ens_char(c: char) -> bool {
    if c.is_ascii() {
        c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_'
    } else {
        !c.is_control() && !c.is_whitespace() && !display::is_hidden(c)
    }
}

/// `0x` followed by 40 hex digits. All-lowercase and all-uppercase carry no checksum;
/// mixed case must match EIP-55, because a single flipped letter is how a tampered
/// address shows up.
pub fn parse_address(raw: &str) -> Result<Address, AddressError> {
    let hex = raw.strip_prefix("0x").ok_or(AddressError::InvalidAddress)?;
    if hex.len() != 40 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AddressError::InvalidAddress);
    }
    let address: Address = raw.parse().map_err(|_| AddressError::InvalidAddress)?;
    let has_lower = hex.bytes().any(|b| b.is_ascii_lowercase());
    let has_upper = hex.bytes().any(|b| b.is_ascii_uppercase());
    if has_lower && has_upper && address.to_checksum(None) != raw {
        return Err(AddressError::ChecksumMismatch);
    }
    Ok(address)
}

/// Anything without a dot that starts like an address is treated as one, so a mistyped
/// address is reported as such rather than as a bad name.
pub fn parse_target(raw: &str) -> Result<Target, AddressError> {
    let looks_like_address = raw.get(..2).is_some_and(|p| p.eq_ignore_ascii_case("0x"));
    if looks_like_address && !raw.contains('.') {
        parse_address(raw).map(Target::Address)
    } else {
        EnsName::parse(raw).map(Target::Ens)
    }
}
