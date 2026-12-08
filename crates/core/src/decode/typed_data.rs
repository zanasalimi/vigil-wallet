use std::collections::BTreeMap;

use alloy_primitives::{Address, U256, hex};
use serde_json::Value;

use super::summary::{ReasonCode, Refusal, Severity, Summary, SummaryKind};
use super::text::sanitize;
use super::{DecodeContext, MAX_INPUT_BYTES, typed_known};

const MAX_TYPES: usize = 256;
const MAX_FIELDS_PER_TYPE: usize = 128;
const MAX_DEPTH: usize = 16;
/// Upper bound on rendered leaf values. Truncating would hide part of what is signed, so
/// anything larger is refused.
const MAX_LEAVES: usize = 512;

#[derive(Debug)]
pub(super) struct Field {
    pub name: String,
    pub ty: String,
}

#[derive(Debug, Default)]
pub(super) struct Types(BTreeMap<String, Vec<Field>>);

impl Types {
    fn parse(value: &Value) -> Result<Self, Refusal> {
        let map = value.as_object().ok_or_else(Refusal::malformed)?;
        if map.len() > MAX_TYPES {
            return Err(Refusal::new(ReasonCode::InputTooLarge));
        }
        let mut types = BTreeMap::new();
        for (name, fields) in map {
            let fields = fields.as_array().ok_or_else(Refusal::malformed)?;
            if fields.len() > MAX_FIELDS_PER_TYPE {
                return Err(Refusal::new(ReasonCode::InputTooLarge));
            }
            let parsed = fields
                .iter()
                .map(|f| {
                    Some(Field {
                        name: f.get("name")?.as_str()?.to_owned(),
                        ty: f.get("type")?.as_str()?.to_owned(),
                    })
                })
                .collect::<Option<Vec<_>>>()
                .ok_or_else(Refusal::malformed)?;
            types.insert(name.clone(), parsed);
        }
        Ok(Self(types))
    }

    pub(super) fn fields(&self, name: &str) -> Option<&[Field]> {
        self.0.get(name).map(Vec::as_slice)
    }

    /// True when `name` is declared with exactly these `(field, type)` pairs in this order.
    /// The order matters because it fixes the EIP-712 type hash.
    pub(super) fn has_shape(&self, name: &str, shape: &[(&str, &str)]) -> bool {
        self.fields(name)
            .is_some_and(|fields| matches_shape(fields, shape))
    }
}

pub(super) fn matches_shape(fields: &[Field], shape: &[(&str, &str)]) -> bool {
    fields.len() == shape.len()
        && fields
            .iter()
            .zip(shape)
            .all(|(f, (n, t))| f.name == *n && f.ty == *t)
}

pub(super) struct Request<'a> {
    pub ctx: &'a DecodeContext<'a>,
    pub types: Types,
    pub primary: &'a str,
    pub message: &'a Value,
    pub verifying_contract: Address,
}

/// Decodes EIP-712 typed data given as JSON. Domain problems are refusals; a primary type
/// the decoder has no schema for is decoded field by field and carries
/// [`ReasonCode::UnsupportedTypedData`], which the policy layer treats as a refusal.
pub fn decode_typed_data(ctx: &DecodeContext<'_>, json: &[u8]) -> Result<Summary, Refusal> {
    if json.len() > MAX_INPUT_BYTES {
        return Err(Refusal::new(ReasonCode::InputTooLarge));
    }
    let root: Value = serde_json::from_slice(json).map_err(|_| Refusal::malformed())?;
    let types = Types::parse(root.get("types").ok_or_else(Refusal::malformed)?)?;
    let primary = root
        .get("primaryType")
        .and_then(Value::as_str)
        .ok_or_else(Refusal::malformed)?;
    let message = root
        .get("message")
        .filter(|m| m.is_object())
        .ok_or_else(Refusal::malformed)?;
    let domain = root
        .get("domain")
        .and_then(Value::as_object)
        .ok_or_else(Refusal::malformed)?;
    if primary == "EIP712Domain" || types.fields(primary).is_none() {
        return Err(Refusal::malformed());
    }

    let (chain_id, verifying_contract) = validate_domain(&types, domain, ctx.chain_id)?;
    let request = Request {
        ctx,
        types,
        primary,
        message,
        verifying_contract,
    };

    let mut summary = Summary::new(SummaryKind::TypedData);
    summary.info(format!(
        "Signs \"{}\" for contract {verifying_contract} on chain {chain_id}",
        printable(primary)
    ));
    if !typed_known::describe(&request, &mut summary)? {
        summary.flag(
            Severity::Red,
            ReasonCode::UnsupportedTypedData,
            "Vigil does not know what this kind of request does. Every field is listed below, exactly as signed",
        );
        let mut lines = Vec::new();
        flatten(&request.types, primary, message, primary, 0, &mut lines)?;
        for line in lines {
            summary.info(line);
        }
    }
    Ok(summary)
}

fn printable(text: &str) -> String {
    sanitize(text).map_or_else(|| "(unprintable)".to_owned(), |(s, _)| s)
}

/// Both `chainId` and `verifyingContract` must be signed over and present, and the chain
/// must be the one the user is on, otherwise a signature collected here could be replayed
/// elsewhere or against a lookalike contract.
fn validate_domain(
    types: &Types,
    domain: &serde_json::Map<String, Value>,
    request_chain: u64,
) -> Result<(U256, Address), Refusal> {
    let incomplete = || Refusal::new(ReasonCode::DomainIncomplete);
    let signed_fields: Vec<&str> = match types.fields("EIP712Domain") {
        Some(fields) => fields.iter().map(|f| f.name.as_str()).collect(),
        None => domain.keys().map(String::as_str).collect(),
    };
    if !signed_fields.contains(&"chainId") || !signed_fields.contains(&"verifyingContract") {
        return Err(incomplete());
    }
    let chain_id = domain
        .get("chainId")
        .and_then(parse_uint)
        .ok_or_else(incomplete)?;
    let contract = domain
        .get("verifyingContract")
        .and_then(parse_address)
        .ok_or_else(incomplete)?;
    if chain_id != U256::from(request_chain) {
        return Err(Refusal::new(ReasonCode::DomainChainMismatch));
    }
    Ok((chain_id, contract))
}

pub(super) fn parse_uint(value: &Value) -> Option<U256> {
    match value {
        Value::Number(n) => n.as_u64().map(U256::from),
        Value::String(s) => {
            let (digits, radix) = s.strip_prefix("0x").map_or((s.as_str(), 10), |h| (h, 16));
            if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
                return None;
            }
            U256::from_str_radix(digits, radix.into()).ok()
        }
        _ => None,
    }
}

pub(super) fn parse_address(value: &Value) -> Option<Address> {
    let s = value.as_str()?.strip_prefix("0x")?;
    (s.len() == 40)
        .then(|| hex::decode(s).ok())
        .flatten()
        .map(|b| Address::from_slice(&b))
}

pub(super) fn parse_bytes(value: &Value) -> Option<Vec<u8>> {
    hex::decode(value.as_str()?.strip_prefix("0x")?).ok()
}

/// Renders one atomic value of EIP-712 type `ty`.
fn render_leaf(ty: &str, value: &Value) -> Result<String, Refusal> {
    let bad = Refusal::malformed;
    if ty == "address" {
        return parse_address(value).map(|a| a.to_string()).ok_or_else(bad);
    }
    if ty == "bool" {
        return value.as_bool().map(|b| b.to_string()).ok_or_else(bad);
    }
    if ty == "string" {
        let text = value.as_str().ok_or_else(bad)?;
        let (shown, _) = sanitize(text).ok_or_else(bad)?;
        return Ok(format!("\"{shown}\""));
    }
    if ty == "bytes" {
        return parse_bytes(value)
            .map(|b| format!("0x{}", hex::encode(b)))
            .ok_or_else(bad);
    }
    if let Some(n) = ty
        .strip_prefix("bytes")
        .and_then(|n| n.parse::<usize>().ok())
    {
        let bytes = parse_bytes(value).filter(|b| (1..=32).contains(&n) && b.len() == n);
        return bytes
            .map(|b| format!("0x{}", hex::encode(b)))
            .ok_or_else(bad);
    }
    if ty.strip_prefix("uint").is_some_and(is_bits) {
        return parse_uint(value).map(|v| v.to_string()).ok_or_else(bad);
    }
    if ty.strip_prefix("int").is_some_and(is_bits) {
        return render_int(value).ok_or_else(bad);
    }
    Err(bad())
}

fn is_bits(suffix: &str) -> bool {
    suffix
        .parse::<u16>()
        .is_ok_and(|n| n % 8 == 0 && (8..=256).contains(&n))
}

fn render_int(value: &Value) -> Option<String> {
    match value {
        Value::Number(n) => n.as_i64().map(|v| v.to_string()),
        Value::String(s) => {
            let digits = s.strip_prefix('-').unwrap_or(s);
            (!digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())).then(|| s.clone())
        }
        _ => None,
    }
}

/// Splits `T[]` or `T[n]` into the element type.
pub(super) fn array_element(ty: &str) -> Option<&str> {
    let inner = ty.strip_suffix(']')?;
    let (elem, len) = inner.rsplit_once('[')?;
    (len.is_empty() || len.chars().all(|c| c.is_ascii_digit())).then_some(elem)
}

/// Appends `path: value` lines for every leaf of `value`, walking `ty` so that the output
/// follows the signed schema rather than whatever extra keys the JSON carries.
pub(super) fn flatten(
    types: &Types,
    ty: &str,
    value: &Value,
    path: &str,
    depth: usize,
    out: &mut Vec<String>,
) -> Result<(), Refusal> {
    if depth > MAX_DEPTH || out.len() > MAX_LEAVES {
        return Err(Refusal::new(ReasonCode::InputTooLarge));
    }
    if let Some(elem) = array_element(ty) {
        let items = value.as_array().ok_or_else(Refusal::malformed)?;
        for (i, item) in items.iter().enumerate() {
            flatten(types, elem, item, &format!("{path}[{i}]"), depth + 1, out)?;
        }
        return Ok(());
    }
    if let Some(fields) = types.fields(ty) {
        for field in fields {
            let inner = value.get(&field.name).ok_or_else(Refusal::malformed)?;
            flatten(
                types,
                &field.ty,
                inner,
                &format!("{path}.{}", printable(&field.name)),
                depth + 1,
                out,
            )?;
        }
        return Ok(());
    }
    out.push(format!("{path}: {}", render_leaf(ty, value)?));
    Ok(())
}
