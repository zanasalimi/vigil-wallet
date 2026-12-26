//! The fixed-size encoding of a wallet list. Big-endian, always [`LIST_LEN`] bytes, zero
//! wherever nothing is stored. Decoding checks every byte, so exactly one encoding of a list
//! decodes and `encode(decode(b)) == b`.

use alloy_primitives::Address;

use super::{
    DERIVED_LIMIT, ENTRY_LEN, FALLBACK_ID, HEADER_LEN, LIST_LEN, LIST_VERSION, MAGIC, MAX_WALLETS,
    NAME_MAX_BYTES, WalletEntry, WalletError, WalletId, WalletKind, WalletList, WalletName,
};
use crate::keys::MAX_IMPORTED_KEYS;

const FLAG_DISCOVERY_PENDING: u8 = 0b01;
const FLAG_BACKUP_STALE: u8 = 0b10;
const KIND_DERIVED: u8 = 1;
const KIND_IMPORTED: u8 = 2;
const KIND_WATCH: u8 = 3;
const NAME_AT: usize = 27;

pub(super) fn encode(list: &WalletList) -> Vec<u8> {
    let mut out = Vec::with_capacity(LIST_LEN);
    out.extend_from_slice(MAGIC);
    out.push(LIST_VERSION);
    out.push(u8::from(list.reserve_seen));
    // The list's own transitions keep next_index at or below the limit, which fits a byte.
    out.push(u8::try_from(list.next_index).unwrap_or(u8::MAX));
    let mut flags = 0;
    if list.discovery_pending {
        flags |= FLAG_DISCOVERY_PENDING;
    }
    if list.backup_stale {
        flags |= FLAG_BACKUP_STALE;
    }
    out.push(flags);
    out.extend_from_slice(&list.next_id.to_be_bytes());
    out.push(u8::try_from(list.occupied().count()).unwrap_or(u8::MAX));
    out.extend_from_slice(&[0; 3]);
    for entry in &list.entries {
        let start = out.len();
        if let Some(entry) = entry {
            let (kind, field) = match entry.kind {
                WalletKind::Derived { index } => {
                    (KIND_DERIVED, u8::try_from(index).unwrap_or(u8::MAX))
                }
                WalletKind::Imported { slot } => (KIND_IMPORTED, slot),
                WalletKind::Watch => (KIND_WATCH, 0),
            };
            let name = entry.name.as_str().as_bytes();
            out.push(kind);
            out.push(field);
            out.extend_from_slice(&entry.id.0.to_be_bytes());
            out.extend_from_slice(entry.address.as_slice());
            out.push(u8::try_from(name.len()).unwrap_or(u8::MAX));
            out.extend_from_slice(name);
        }
        out.resize(start + ENTRY_LEN, 0);
    }
    out
}

fn byte(bytes: &[u8], at: usize) -> Result<u8, WalletError> {
    bytes.get(at).copied().ok_or(WalletError::Unreadable)
}

fn be_u32(bytes: &[u8], at: usize) -> Result<u32, WalletError> {
    let field = bytes
        .get(at..at + 4)
        .and_then(|b| <[u8; 4]>::try_from(b).ok())
        .ok_or(WalletError::Unreadable)?;
    Ok(u32::from_be_bytes(field))
}

fn all_zero(bytes: &[u8]) -> bool {
    bytes.iter().all(|b| *b == 0)
}

fn check(condition: bool) -> Result<(), WalletError> {
    if condition {
        Ok(())
    } else {
        Err(WalletError::Unreadable)
    }
}

fn decode_entry(raw: &[u8], next_index: u32) -> Result<WalletEntry, WalletError> {
    let field = byte(raw, 1)?;
    let kind = match byte(raw, 0)? {
        KIND_DERIVED => {
            let index = u32::from(field);
            // next_index is at most DERIVED_LIMIT, so this also keeps the index in range.
            check(index < next_index)?;
            WalletKind::Derived { index }
        }
        KIND_IMPORTED => {
            check(usize::from(field) < MAX_IMPORTED_KEYS)?;
            WalletKind::Imported { slot: field }
        }
        KIND_WATCH => {
            check(field == 0)?;
            WalletKind::Watch
        }
        _ => return Err(WalletError::Unreadable),
    };
    let address = Address::from_slice(raw.get(6..26).ok_or(WalletError::Unreadable)?);
    check(address != Address::ZERO)?;
    let len = usize::from(byte(raw, 26)?);
    check((1..=NAME_MAX_BYTES).contains(&len))?;
    let name_field = raw
        .get(NAME_AT..NAME_AT + NAME_MAX_BYTES)
        .ok_or(WalletError::Unreadable)?;
    let (text, padding) = name_field
        .split_at_checked(len)
        .ok_or(WalletError::Unreadable)?;
    check(all_zero(padding) && all_zero(raw.get(NAME_AT + NAME_MAX_BYTES..).unwrap_or(&[1])))?;
    let text = std::str::from_utf8(text).map_err(|_| WalletError::Unreadable)?;
    let name = WalletName::parse(text).map_err(|_| WalletError::Unreadable)?;
    check(name.as_str() == text)?;
    Ok(WalletEntry {
        id: WalletId(be_u32(raw, 2)?),
        kind,
        name,
        address,
    })
}

pub(super) fn decode(bytes: &[u8]) -> Result<WalletList, WalletError> {
    check(bytes.len() == LIST_LEN)?;
    let (header, body) = bytes
        .split_at_checked(HEADER_LEN)
        .ok_or(WalletError::Unreadable)?;
    check(header.get(..4) == Some(MAGIC.as_slice()) && byte(header, 4)? == LIST_VERSION)?;
    let reserve_seen = match byte(header, 5)? {
        0 => false,
        1 => true,
        _ => return Err(WalletError::Unreadable),
    };
    let next_index = u32::from(byte(header, 6)?);
    check(next_index <= DERIVED_LIMIT)?;
    let flags = byte(header, 7)?;
    check(flags & !(FLAG_DISCOVERY_PENDING | FLAG_BACKUP_STALE) == 0)?;
    let next_id = be_u32(header, 8)?;
    let count = usize::from(byte(header, 12)?);
    check((1..=MAX_WALLETS).contains(&count) && all_zero(header.get(13..).unwrap_or(&[1])))?;

    let mut entries: [Option<WalletEntry>; MAX_WALLETS] = Default::default();
    let mut previous_id: Option<u32> = None;
    for (position, (slot, raw)) in entries.iter_mut().zip(body.chunks(ENTRY_LEN)).enumerate() {
        if position >= count {
            check(all_zero(raw))?;
            continue;
        }
        let entry = decode_entry(raw, next_index)?;
        // The stand-in list is the one shape whose id is not below `next_id`.
        let stand_in = count == 1 && entry.id == FALLBACK_ID && next_id == FALLBACK_ID.0;
        check(stand_in || entry.id.0 < next_id)?;
        check(previous_id.is_none_or(|id| id < entry.id.0))?;
        previous_id = Some(entry.id.0);
        *slot = Some(entry);
    }
    let list = WalletList {
        reserve_seen,
        next_index,
        discovery_pending: flags & FLAG_DISCOVERY_PENDING != 0,
        backup_stale: flags & FLAG_BACKUP_STALE != 0,
        next_id,
        entries,
    };
    check(list.is_consistent())?;
    Ok(list)
}
