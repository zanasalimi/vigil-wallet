//! EIP-712 hashing. Stricter than the standard asks: a value must have exactly the declared
//! type, and a key the schema does not declare is refused instead of ignored, so the digest
//! covers everything the JSON says and nothing the user was not shown.

use std::collections::{BTreeMap, BTreeSet};

use alloy_primitives::{U256, keccak256};
use serde_json::Value;

use super::summary::{ReasonCode, Refusal};
use super::typed_data::{
    Field, Types, array_element, is_bits, parse_address, parse_bytes, parse_uint,
};

const MAX_DEPTH: usize = 16;
/// Upper bound on encoded values, so a small document cannot demand unbounded hashing.
const MAX_NODES: usize = 20_000;

pub(super) fn signing_hash(
    types: &Types,
    primary: &str,
    message: &Value,
    domain: &Value,
) -> Result<[u8; 32], Refusal> {
    check_names(types)?;
    let mut hasher = Hasher {
        types,
        type_hashes: BTreeMap::new(),
        nodes: 0,
    };
    let domain_separator = hasher.struct_hash("EIP712Domain", domain, 0)?;
    let message_hash = hasher.struct_hash(primary, message, 0)?;
    let mut preimage = Vec::with_capacity(66);
    preimage.extend_from_slice(&[0x19, 0x01]);
    preimage.extend_from_slice(&domain_separator);
    preimage.extend_from_slice(&message_hash);
    Ok(keccak256(preimage).0)
}

fn malformed<T>() -> Result<T, Refusal> {
    Err(Refusal::malformed())
}

fn is_identifier(name: &str) -> bool {
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Whether `name` is a type the standard defines, so a struct cannot take its place.
fn is_atomic(name: &str) -> bool {
    name == "address"
        || name == "bool"
        || name == "string"
        || name == "bytes"
        || name
            .strip_prefix("bytes")
            .and_then(|n| n.parse::<usize>().ok())
            .is_some_and(|n| (1..=32).contains(&n))
        || name.strip_prefix("uint").is_some_and(is_bits)
        || name.strip_prefix("int").is_some_and(is_bits)
}

/// Struct and field names go into the type string that is hashed, so characters that could
/// end a field or a type early are refused.
fn check_names(types: &Types) -> Result<(), Refusal> {
    for name in types.names() {
        if !is_identifier(name) || is_atomic(name) {
            return malformed();
        }
        for field in types.fields(name).unwrap_or_default() {
            if !is_identifier(&field.name) {
                return malformed();
            }
        }
    }
    Ok(())
}

/// The struct a field type refers to, looking through array suffixes.
fn struct_of(ty: &str) -> &str {
    let mut base = ty;
    while let Some(elem) = array_element(base) {
        base = elem;
    }
    base
}

struct Hasher<'a> {
    types: &'a Types,
    type_hashes: BTreeMap<String, [u8; 32]>,
    nodes: usize,
}

impl Hasher<'_> {
    fn type_hash(&mut self, name: &str) -> Result<[u8; 32], Refusal> {
        if let Some(hash) = self.type_hashes.get(name) {
            return Ok(*hash);
        }
        let hash = keccak256(self.encode_type(name)?).0;
        self.type_hashes.insert(name.to_owned(), hash);
        Ok(hash)
    }

    /// `Name(type field,...)` followed by every struct it references, once each, sorted by name.
    fn encode_type(&self, primary: &str) -> Result<String, Refusal> {
        let mut referenced = BTreeSet::new();
        let mut pending = vec![primary];
        while let Some(name) = pending.pop() {
            let fields = self.types.fields(name).ok_or_else(Refusal::malformed)?;
            for field in fields {
                let target = struct_of(&field.ty);
                if is_atomic(target) {
                    continue;
                }
                if !self.types.contains(target) {
                    return malformed();
                }
                if target != primary && referenced.insert(target) {
                    pending.push(target);
                }
            }
        }
        let mut out = String::new();
        for name in std::iter::once(primary).chain(referenced) {
            out.push_str(name);
            out.push('(');
            let fields = self.types.fields(name).ok_or_else(Refusal::malformed)?;
            let joined: Vec<String> = fields
                .iter()
                .map(|Field { name, ty }| format!("{ty} {name}"))
                .collect();
            out.push_str(&joined.join(","));
            out.push(')');
        }
        Ok(out)
    }

    fn struct_hash(
        &mut self,
        name: &str,
        value: &Value,
        depth: usize,
    ) -> Result<[u8; 32], Refusal> {
        if depth > MAX_DEPTH {
            return malformed();
        }
        let object = value.as_object().ok_or_else(Refusal::malformed)?;
        let fields = self.types.fields(name).ok_or_else(Refusal::malformed)?;
        if object
            .keys()
            .any(|key| !fields.iter().any(|f| f.name == *key))
        {
            return malformed();
        }
        let mut encoded = Vec::with_capacity(32 * (fields.len() + 1));
        encoded.extend_from_slice(&self.type_hash(name)?);
        for field in fields {
            let inner = object.get(&field.name).ok_or_else(Refusal::malformed)?;
            encoded.extend_from_slice(&self.encode_value(&field.ty, inner, depth + 1)?);
        }
        Ok(keccak256(encoded).0)
    }

    fn encode_value(&mut self, ty: &str, value: &Value, depth: usize) -> Result<[u8; 32], Refusal> {
        self.nodes += 1;
        if self.nodes > MAX_NODES || depth > MAX_DEPTH {
            return Err(Refusal::new(ReasonCode::InputTooLarge));
        }
        if let Some(elem) = array_element(ty) {
            let items = value.as_array().ok_or_else(Refusal::malformed)?;
            let declared = ty
                .strip_suffix(']')
                .and_then(|t| t.rsplit_once('['))
                .map(|(_, len)| len)
                .filter(|len| !len.is_empty());
            if let Some(len) = declared {
                let len: usize = len.parse().map_err(|_| Refusal::malformed())?;
                if items.len() != len {
                    return malformed();
                }
            }
            let mut joined = Vec::with_capacity(32 * items.len());
            for item in items {
                joined.extend_from_slice(&self.encode_value(elem, item, depth + 1)?);
            }
            return Ok(keccak256(joined).0);
        }
        if !is_atomic(ty) {
            return self.struct_hash(ty, value, depth);
        }
        atomic(ty, value)
    }
}

fn atomic(ty: &str, value: &Value) -> Result<[u8; 32], Refusal> {
    let bad = Refusal::malformed;
    let mut word = [0u8; 32];
    match ty {
        "address" => {
            let address = parse_address(value).ok_or_else(bad)?;
            word.get_mut(12..)
                .ok_or_else(bad)?
                .copy_from_slice(address.as_slice());
        }
        "bool" => word[31] = u8::from(value.as_bool().ok_or_else(bad)?),
        "string" => return Ok(keccak256(value.as_str().ok_or_else(bad)?).0),
        "bytes" => return Ok(keccak256(parse_bytes(value).ok_or_else(bad)?).0),
        _ => {
            if let Some(n) = ty
                .strip_prefix("bytes")
                .and_then(|n| n.parse::<usize>().ok())
            {
                let bytes = parse_bytes(value)
                    .filter(|b| b.len() == n)
                    .ok_or_else(bad)?;
                word.get_mut(..n).ok_or_else(bad)?.copy_from_slice(&bytes);
            } else if let Some(bits) = ty
                .strip_prefix("uint")
                .and_then(|n| n.parse::<usize>().ok())
            {
                let n = parse_uint(value)
                    .filter(|n| n.bit_len() <= bits)
                    .ok_or_else(bad)?;
                word = n.to_be_bytes();
            } else if let Some(bits) = ty.strip_prefix("int").and_then(|n| n.parse::<usize>().ok())
            {
                word = signed(value, bits).ok_or_else(bad)?.to_be_bytes();
            } else {
                return malformed();
            }
        }
    }
    Ok(word)
}

/// Two's complement of a decimal (or non-negative hex) integer that fits `bits` bits signed.
fn signed(value: &Value, bits: usize) -> Option<U256> {
    let negative = matches!(value, Value::Number(n) if n.as_i64().is_some_and(|v| v < 0))
        || matches!(value, Value::String(s) if s.starts_with('-'));
    let magnitude = if negative {
        match value {
            Value::Number(n) => U256::from(n.as_i64()?.unsigned_abs()),
            Value::String(s) => parse_uint(&Value::String(s.strip_prefix('-')?.to_owned()))?,
            _ => return None,
        }
    } else {
        parse_uint(value)?
    };
    let limit = U256::from(1u8) << (bits - 1);
    if negative {
        (magnitude <= limit && !magnitude.is_zero()).then(|| magnitude.wrapping_neg())
    } else {
        (magnitude < limit).then_some(magnitude)
    }
}
