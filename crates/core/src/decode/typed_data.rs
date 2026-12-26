use std::collections::BTreeMap;

use alloy_primitives::{Address, U256, hex};
use serde_json::Value;

use super::summary::{
    ReasonCode, Refusal, Severity, Summary, SummaryKind, TypedData, TypedDataKind, TypedDomain,
    TypedField,
};
use super::text::sanitize;
use super::{DecodeContext, strict_json, typed_hash, typed_known};

/// Larger than any real order or permit.
const MAX_TYPED_DATA_BYTES: usize = 64 * 1024;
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

    pub(super) fn contains(&self, name: &str) -> bool {
        self.0.contains_key(name)
    }

    fn declare(&mut self, name: &str, fields: Vec<Field>) {
        self.0.insert(name.to_owned(), fields);
    }

    pub(super) fn names(&self) -> impl Iterator<Item = &str> {
        self.0.keys().map(String::as_str)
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
    pub types: &'a Types,
    pub primary: &'a str,
    pub message: &'a Value,
    pub verifying_contract: Address,
}

/// Typed data that passed the structural and domain checks, ready to describe and hash.
struct Document {
    root: Value,
    types: Types,
    chain_id: U256,
    verifying_contract: Address,
}

impl Document {
    fn parse(ctx: &DecodeContext<'_>, json: &[u8]) -> Result<Self, Refusal> {
        if json.len() > MAX_TYPED_DATA_BYTES {
            return Err(Refusal::new(ReasonCode::InputTooLarge));
        }
        let root = strict_json::parse(json).ok_or_else(Refusal::malformed)?;
        let mut types = Types::parse(root.get("types").ok_or_else(Refusal::malformed)?)?;
        let primary = root
            .get("primaryType")
            .and_then(Value::as_str)
            .ok_or_else(Refusal::malformed)?;
        root.get("message")
            .filter(|m| m.is_object())
            .ok_or_else(Refusal::malformed)?;
        let domain = root
            .get("domain")
            .and_then(Value::as_object)
            .ok_or_else(Refusal::malformed)?;
        if primary == "EIP712Domain" || types.fields(primary).is_none() {
            return Err(Refusal::malformed());
        }
        let (chain_id, verifying_contract) = validate_domain(&mut types, domain, ctx.chain_id)?;
        Ok(Self {
            root,
            types,
            chain_id,
            verifying_contract,
        })
    }

    fn primary(&self) -> &str {
        self.root
            .get("primaryType")
            .and_then(Value::as_str)
            .unwrap_or_default()
    }

    fn message(&self) -> &Value {
        self.root.get("message").unwrap_or(&Value::Null)
    }

    fn domain(&self) -> &Value {
        self.root.get("domain").unwrap_or(&Value::Null)
    }
}

/// The EIP-712 signing hash of typed data, `keccak256(0x1901 || domainSeparator ||
/// hashStruct(message))`. The same strict checks as [`decode_typed_data`] apply, and any
/// value the schema does not describe exactly is refused, so what is hashed is what is shown.
pub fn typed_data_digest(ctx: &DecodeContext<'_>, json: &[u8]) -> Result<[u8; 32], Refusal> {
    let document = Document::parse(ctx, json)?;
    typed_hash::signing_hash(
        &document.types,
        document.primary(),
        document.message(),
        document.domain(),
    )
}

/// Decodes EIP-712 typed data given as JSON. Domain problems are refusals; a primary type
/// the decoder has no schema for is decoded field by field and carries
/// [`ReasonCode::UnsupportedTypedData`], which the policy layer treats as a refusal.
pub fn decode_typed_data(ctx: &DecodeContext<'_>, json: &[u8]) -> Result<Summary, Refusal> {
    let document = Document::parse(ctx, json)?;
    // A request that cannot be hashed cannot be signed, so it is refused before anything is
    // described.
    typed_hash::signing_hash(
        &document.types,
        document.primary(),
        document.message(),
        document.domain(),
    )?;
    let primary = document.primary();
    let request = Request {
        ctx,
        types: &document.types,
        primary,
        message: document.message(),
        verifying_contract: document.verifying_contract,
    };

    let mut fields = Vec::new();
    let mut escaped = false;
    flatten(
        request.types,
        primary,
        request.message,
        primary,
        0,
        &mut fields,
        &mut escaped,
    )?;
    let mut summary = Summary::new(SummaryKind::TypedData);
    if escaped {
        flag_hidden_characters(&mut summary);
    }
    summary.info(format!(
        "Signs \"{}\" for contract {} on chain {}",
        printable(primary),
        document.verifying_contract,
        document.chain_id
    ));
    let name = domain_text(&document, "name");
    let version = domain_text(&document, "version");
    if [&name, &version]
        .into_iter()
        .any(|text| text.as_ref().is_some_and(|(_, hidden)| *hidden))
    {
        flag_hidden_characters(&mut summary);
    }
    summary.typed_data = Some(TypedData {
        kind: TypedDataKind::Eip2612Permit,
        primary_type: printable(primary),
        domain: TypedDomain {
            name: name.map(|(text, _)| text),
            version: version.map(|(text, _)| text),
            chain_id: document.chain_id,
            verifying_contract: document.verifying_contract,
            label: typed_known::label(document.verifying_contract),
        },
        grants: Vec::new(),
        order: None,
        fields: fields.clone(),
    });
    if !typed_known::describe(&request, &mut summary)? {
        summary.typed_data = None;
        summary.flag(
            Severity::Red,
            ReasonCode::UnsupportedTypedData,
            "Vigil does not know what this kind of request does. Every field is listed below, exactly as signed",
        );
        for field in fields {
            summary.info(format!("{}: {}", field.path, field.value));
        }
    }
    Ok(summary)
}

fn flag_hidden_characters(summary: &mut Summary) {
    summary.flag(
        Severity::Caution,
        ReasonCode::ControlCharacters,
        "A signed text contains invisible or text-reordering characters, shown here as \\u{...} escapes",
    );
}

/// The domain's `name` or `version` as shown, and whether it held characters that had to be
/// escaped or could not be shown at all.
fn domain_text(document: &Document, key: &str) -> Option<(String, bool)> {
    let text = document.root.get("domain")?.get(key)?.as_str()?;
    Some(match sanitize(text) {
        Some((shown, escaped)) => (one_line(&shown), escaped),
        None => ("(unprintable)".to_owned(), true),
    })
}

fn printable(text: &str) -> String {
    sanitize(text).map_or_else(|| "(unprintable)".to_owned(), |(s, _)| one_line(&s))
}

/// The sheet lays a value holding a line break out as a list, so a signed string could draw rows
/// that look like the sheet's own. Its breaks are shown as escapes instead.
fn one_line(text: &str) -> String {
    text.replace('\r', "\\r").replace('\n', "\\n")
}

/// The five fields EIP-712 defines for a domain, in the order the standard lists them, with
/// the only type each may have.
const DOMAIN_FIELDS: &[(&str, &str)] = &[
    ("name", "string"),
    ("version", "string"),
    ("chainId", "uint256"),
    ("verifyingContract", "address"),
    ("salt", "bytes32"),
];

/// The domain must say exactly what it signs over: only the standard fields, each once with
/// its standard type, every declared field present and no value that is not declared. Both
/// `chainId` and `verifyingContract` must be signed over, and the chain must be the one the
/// user is on, otherwise a signature collected here could be replayed elsewhere or against a
/// lookalike contract. A domain without a declared type gets the one its keys imply.
fn validate_domain(
    types: &mut Types,
    domain: &serde_json::Map<String, Value>,
    request_chain: u64,
) -> Result<(U256, Address), Refusal> {
    let incomplete = || Refusal::new(ReasonCode::DomainIncomplete);
    let unexpected = || Refusal::new(ReasonCode::DomainUnexpectedField);
    if types.fields("EIP712Domain").is_none() {
        let implied = DOMAIN_FIELDS
            .iter()
            .filter(|(name, _)| domain.contains_key(*name))
            .map(|(name, ty)| Field {
                name: (*name).to_owned(),
                ty: (*ty).to_owned(),
            })
            .collect();
        types.declare("EIP712Domain", implied);
    }
    let declared = types.fields("EIP712Domain").ok_or_else(incomplete)?;
    let standard = |f: &Field| DOMAIN_FIELDS.contains(&(f.name.as_str(), f.ty.as_str()));
    let repeated = declared.iter().enumerate().any(|(i, f)| {
        declared
            .iter()
            .take(i)
            .any(|earlier| earlier.name == f.name)
    });
    if repeated || !declared.iter().all(standard) {
        return Err(unexpected());
    }
    let signed = |name: &str| declared.iter().any(|f| f.name == name);
    if !signed("chainId") || !signed("verifyingContract") {
        return Err(incomplete());
    }
    if domain
        .keys()
        .any(|key| !declared.iter().any(|f| f.name == *key))
    {
        return Err(unexpected());
    }
    if declared.iter().any(|f| !domain.contains_key(&f.name)) {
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
fn render_leaf(ty: &str, value: &Value, escaped: &mut bool) -> Result<String, Refusal> {
    let bad = Refusal::malformed;
    if ty == "address" {
        return parse_address(value).map(|a| a.to_string()).ok_or_else(bad);
    }
    if ty == "bool" {
        return value.as_bool().map(|b| b.to_string()).ok_or_else(bad);
    }
    if ty == "string" {
        let text = value.as_str().ok_or_else(bad)?;
        let (shown, hidden) = sanitize(text).ok_or_else(bad)?;
        *escaped |= hidden;
        return Ok(format!("\"{}\"", one_line(&shown)));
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

pub(super) fn is_bits(suffix: &str) -> bool {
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
    out: &mut Vec<TypedField>,
    escaped: &mut bool,
) -> Result<(), Refusal> {
    if depth > MAX_DEPTH || out.len() > MAX_LEAVES {
        return Err(Refusal::new(ReasonCode::InputTooLarge));
    }
    if let Some(elem) = array_element(ty) {
        let items = value.as_array().ok_or_else(Refusal::malformed)?;
        for (i, item) in items.iter().enumerate() {
            flatten(
                types,
                elem,
                item,
                &format!("{path}[{i}]"),
                depth + 1,
                out,
                escaped,
            )?;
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
                escaped,
            )?;
        }
        return Ok(());
    }
    out.push(TypedField {
        path: path.to_owned(),
        value: render_leaf(ty, value, escaped)?,
    });
    Ok(())
}
