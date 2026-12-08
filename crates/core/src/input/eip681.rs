//! `ethereum:` payment requests (EIP-681), usually scanned from a QR code.
//!
//! Only a plain payment and an ERC-20 `transfer` can prefill the send screen. Any other
//! function call is parsed so it can be shown, but must go through the full signing flow.

use alloy_primitives::U256;

use super::address::{AddressError, Target, parse_target};
use super::uri::{self, NumberError, Param, QueryError};

pub const MAX_URI_LEN: usize = 2048;
const MAX_PARAMS: usize = 16;
const MAX_FUNCTION_NAME_LEN: usize = 64;
const MAX_TYPE_LEN: usize = 32;
// 10^77 is the largest power of ten below 2^256, so five exponent digits are already
// far beyond anything that fits.
const MAX_EXPONENT_DIGITS: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Eip681Error {
    #[error("the payment request is too long")]
    TooLong,
    #[error("the payment request contains spaces, control characters or a fragment")]
    InvalidCharacter,
    #[error("not an ethereum: payment request")]
    NotEthereumUri,
    #[error(transparent)]
    Target(#[from] AddressError),
    #[error("the chain ID is not valid")]
    InvalidChainId,
    #[error("the function name is not valid")]
    InvalidFunctionName,
    #[error("the parameters are malformed")]
    MalformedQuery,
    #[error("a parameter is not correctly percent-encoded")]
    InvalidPercentEncoding,
    #[error("the payment request has too many parameters")]
    TooManyParameters,
    #[error("the parameter {0} appears more than once")]
    DuplicateParameter(&'static str),
    #[error("the payment request has a parameter that does not belong in it")]
    UnexpectedParameter,
    #[error("both gas and gasLimit are set")]
    ConflictingGasLimit,
    #[error("an amount is not valid: {0}")]
    InvalidAmount(AmountError),
    #[error("the token transfer has no recipient")]
    MissingRecipient,
    #[error("the token must be given as an address, not a name")]
    TokenNotAddress,
    #[error("a function argument is not valid")]
    InvalidArgument,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum AmountError {
    #[error("not a number")]
    Malformed,
    #[error("not a whole number of base units")]
    NotInteger,
    #[error("too large")]
    Overflow,
}

impl From<NumberError> for AmountError {
    fn from(error: NumberError) -> Self {
        match error {
            NumberError::Malformed => Self::Malformed,
            NumberError::Overflow => Self::Overflow,
        }
    }
}

impl From<QueryError> for Eip681Error {
    fn from(error: QueryError) -> Self {
        match error {
            QueryError::Malformed => Self::MalformedQuery,
            QueryError::TooManyParameters => Self::TooManyParameters,
            QueryError::PercentEncoding => Self::InvalidPercentEncoding,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaymentRequest {
    /// The payee for a plain payment, the token contract for a transfer, the contract
    /// for any other call.
    pub target: Target,
    pub chain_id: Option<u64>,
    pub kind: RequestKind,
    pub gas_limit: Option<U256>,
    pub gas_price: Option<U256>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RequestKind {
    Native {
        value: Option<U256>,
    },
    Erc20Transfer {
        recipient: Target,
        amount: Option<U256>,
    },
    ContractCall(ContractCall),
}

/// A call the parser does not interpret. Arguments are kept as written, in order, for
/// the signing flow to encode and show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContractCall {
    pub function: String,
    pub value: Option<U256>,
    pub arguments: Vec<(String, String)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Handling {
    /// Safe to prefill the send screen; the user still reviews and signs as usual.
    Prefill,
    /// Must be treated like a dapp transaction: simulated, risk-scored and shown in full.
    RequiresFullSigningFlow,
}

impl PaymentRequest {
    pub fn handling(&self) -> Handling {
        match self.kind {
            RequestKind::Native { .. } | RequestKind::Erc20Transfer { .. } => Handling::Prefill,
            RequestKind::ContractCall(_) => Handling::RequiresFullSigningFlow,
        }
    }
}

pub fn parse(input: &str) -> Result<PaymentRequest, Eip681Error> {
    if input.len() > MAX_URI_LEN {
        return Err(Eip681Error::TooLong);
    }
    if uri::has_forbidden_chars(input) {
        return Err(Eip681Error::InvalidCharacter);
    }
    let rest = uri::strip_scheme(input, "ethereum").ok_or(Eip681Error::NotEthereumUri)?;
    let rest = rest.strip_prefix("pay-").unwrap_or(rest);
    let (path, query) = uri::split_query(rest);
    let (head, function) = match path.split_once('/') {
        Some((head, function)) => (head, Some(function)),
        None => (path, None),
    };
    let (raw_target, raw_chain_id) = match head.split_once('@') {
        Some((target, chain_id)) => (target, Some(chain_id)),
        None => (head, None),
    };

    let target = parse_target(&uri::percent_decode(raw_target)?)?;
    let chain_id = raw_chain_id
        .map(|raw| uri::parse_chain_id(raw).ok_or(Eip681Error::InvalidChainId))
        .transpose()?;
    if function.is_some_and(|function| !is_function_name(function)) {
        return Err(Eip681Error::InvalidFunctionName);
    }
    let params = match query {
        Some(query) => uri::parse_query(query, MAX_PARAMS)?,
        None => Vec::new(),
    };

    let mut fields = Fields::default();
    let mut arguments = Vec::new();
    for Param { key, value } in params {
        match key {
            "value" => set_once(&mut fields.value, &value, "value")?,
            "gas" => set_once(&mut fields.gas, &value, "gas")?,
            "gasLimit" => set_once(&mut fields.gas_limit, &value, "gasLimit")?,
            "gasPrice" => set_once(&mut fields.gas_price, &value, "gasPrice")?,
            _ if function.is_none() => return Err(Eip681Error::UnexpectedParameter),
            _ => arguments.push((key.to_owned(), value)),
        }
    }
    let gas_limit = match (fields.gas, fields.gas_limit) {
        (Some(_), Some(_)) => return Err(Eip681Error::ConflictingGasLimit),
        (gas, gas_limit) => gas.or(gas_limit),
    };

    let kind = match function {
        None => RequestKind::Native {
            value: fields.value,
        },
        // A transfer that also sends ether is not a plain token send.
        Some("transfer") if fields.value.is_none() => {
            if !matches!(target, Target::Address(_)) {
                return Err(Eip681Error::TokenNotAddress);
            }
            erc20_transfer(arguments)?
        }
        Some(function) => {
            RequestKind::ContractCall(contract_call(function, fields.value, arguments)?)
        }
    };

    Ok(PaymentRequest {
        target,
        chain_id,
        kind,
        gas_limit,
        gas_price: fields.gas_price,
    })
}

#[derive(Default)]
struct Fields {
    value: Option<U256>,
    gas: Option<U256>,
    gas_limit: Option<U256>,
    gas_price: Option<U256>,
}

fn set_once(slot: &mut Option<U256>, raw: &str, name: &'static str) -> Result<(), Eip681Error> {
    if slot.is_some() {
        return Err(Eip681Error::DuplicateParameter(name));
    }
    *slot = Some(parse_amount(raw).map_err(Eip681Error::InvalidAmount)?);
    Ok(())
}

fn erc20_transfer(arguments: Vec<(String, String)>) -> Result<RequestKind, Eip681Error> {
    let mut recipient = None;
    let mut amount = None;
    for (key, value) in arguments {
        match key.as_str() {
            "address" if recipient.is_some() => {
                return Err(Eip681Error::DuplicateParameter("address"));
            }
            "address" => recipient = Some(parse_target(&value)?),
            "uint256" => set_once(&mut amount, &value, "uint256")?,
            _ => return Err(Eip681Error::UnexpectedParameter),
        }
    }
    Ok(RequestKind::Erc20Transfer {
        recipient: recipient.ok_or(Eip681Error::MissingRecipient)?,
        amount,
    })
}

fn contract_call(
    function: &str,
    value: Option<U256>,
    arguments: Vec<(String, String)>,
) -> Result<ContractCall, Eip681Error> {
    let valid = arguments
        .iter()
        .all(|(key, value)| is_abi_type(key) && is_printable_ascii(value));
    if !valid {
        return Err(Eip681Error::InvalidArgument);
    }
    Ok(ContractCall {
        function: function.to_owned(),
        value,
        arguments,
    })
}

fn is_function_name(name: &str) -> bool {
    let mut chars = name.chars();
    let first_ok = chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$');
    first_ok
        && name.len() <= MAX_FUNCTION_NAME_LEN
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

/// An elementary Solidity type name with optional array suffixes, e.g. `uint256[2][]`.
fn is_abi_type(key: &str) -> bool {
    let (base, arrays) = match key.split_once('[') {
        Some((base, arrays)) => (base, Some(arrays)),
        None => (key, None),
    };
    let base_ok = base.starts_with(|c: char| c.is_ascii_lowercase())
        && base
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
    let arrays_ok = arrays.is_none_or(|arrays| {
        arrays.strip_suffix(']').is_some_and(|sizes| {
            sizes
                .split("][")
                .all(|size| size.bytes().all(|b| b.is_ascii_digit()))
        })
    });
    key.len() <= MAX_TYPE_LEN && base_ok && arrays_ok
}

fn is_printable_ascii(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|b| b.is_ascii_graphic())
}

/// EIP-681 numbers: `digits[.digits][(e|E)digits]`, which must come out as a whole
/// number of base units. Signs, hex and empty parts are refused.
fn parse_amount(raw: &str) -> Result<U256, AmountError> {
    let (mantissa, exponent) = match raw.split_once(['e', 'E']) {
        Some((mantissa, exponent)) => (mantissa, Some(exponent)),
        None => (raw, None),
    };
    let (integer, fraction) = match mantissa.split_once('.') {
        Some((integer, fraction)) => (integer, Some(fraction)),
        None => (mantissa, None),
    };
    let all_digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !all_digits(integer)
        || fraction.is_some_and(|f| !all_digits(f))
        || exponent.is_some_and(|e| !all_digits(e) || e.len() > MAX_EXPONENT_DIGITS)
    {
        return Err(AmountError::Malformed);
    }
    let fraction = fraction.unwrap_or("");
    let exponent: usize = match exponent {
        Some(exponent) => exponent.parse().map_err(|_| AmountError::Malformed)?,
        None => 0,
    };

    // Digits of the fraction beyond the exponent would be below one base unit; they are
    // only allowed if they are zeros.
    let kept = fraction.len().min(exponent);
    if !fraction.bytes().skip(kept).all(|b| b == b'0') {
        return Err(AmountError::NotInteger);
    }
    let digits = integer.bytes().chain(fraction.bytes().take(kept));
    let mut value = uri::accumulate_digits(U256::ZERO, digits)?;
    if value.is_zero() {
        return Ok(value);
    }
    let ten = U256::from(10u8);
    // Terminates within 78 rounds: any non-zero value overflows by then.
    for _ in kept..exponent {
        value = value.checked_mul(ten).ok_or(AmountError::Overflow)?;
    }
    Ok(value)
}
