//! The book's bytes: CBOR arrays in a fixed order, so one book has exactly one encoding. A
//! decoder that accepted a second spelling of the same book would let two stores that look the
//! same differ, so the input must equal the encoding of what was read from it.

use alloy_primitives::{Address, B256, U256};
use ciborium::Value;

use super::{
    Attempt, BOOK_VERSION, BookError, BookPairing, Entry, GUARDIAN_KEYS, GuardianKey, MAX_ATTEMPTS,
    MAX_GUARDED_VAULTS, MAX_INACTIVE_PINS, MAX_OWNED_VAULTS, PairKey, PairingBook, PairingId, Pin,
    PinState, RESTORED_PUBKEY, Staged, VaultKey, VaultPin, VaultRole,
};
use crate::pairing::{PairParams, label_is_plain, owner_name_is_plain};

/// Larger than any book the rules allow, so a hostile size is refused before parsing.
const MAX_BOOK_BYTES: usize = 64 * 1024;

pub(super) fn encode(book: &PairingBook) -> Vec<u8> {
    let value = Value::Array(vec![
        uint(u64::from(BOOK_VERSION)),
        Value::Array(book.pairings.iter().map(entry_value).collect()),
        Value::Array(book.pins.iter().map(pin_value).collect()),
        Value::Array(book.staged.iter().map(staged_value).collect()),
    ]);
    let mut out = Vec::new();
    // Writing into a vector cannot fail; an empty result would be refused by `decode`.
    if ciborium::into_writer(&value, &mut out).is_err() {
        out.clear();
    }
    out
}

pub(super) fn decode(bytes: &[u8]) -> Result<PairingBook, BookError> {
    if bytes.len() > MAX_BOOK_BYTES {
        return Err(BookError::Unreadable);
    }
    let value: Value = ciborium::from_reader(bytes).map_err(|_| BookError::Unreadable)?;
    let book = read_book(&value).ok_or(BookError::Unreadable)?;
    if !rules_hold(&book) || encode(&book) != bytes {
        return Err(BookError::Unreadable);
    }
    Ok(book)
}

fn uint(value: u64) -> Value {
    Value::Integer(value.into())
}

fn bytes(value: &[u8]) -> Value {
    Value::Bytes(value.to_vec())
}

fn address(value: Address) -> Value {
    bytes(value.as_slice())
}

fn role_code(role: VaultRole) -> u64 {
    match role {
        VaultRole::Owner => 0,
        VaultRole::Guardian => 1,
    }
}

fn key_value(key: PairKey) -> Value {
    match key {
        PairKey::Account { index } => Value::Array(vec![uint(0), uint(u64::from(index))]),
        PairKey::Guardian {
            key: GuardianKey::Legacy,
            address: at,
        } => Value::Array(vec![uint(1), address(at)]),
        PairKey::Guardian {
            key: GuardianKey::Tree { index },
            address: at,
        } => Value::Array(vec![uint(2), uint(u64::from(index)), address(at)]),
    }
}

fn pairing_value(p: &BookPairing) -> Value {
    Value::Array(vec![
        bytes(&p.id.0),
        uint(role_code(p.role)),
        key_value(p.key),
        address(p.own),
        address(p.peer),
        bytes(&p.peer_pubkey),
        Value::Text(p.peer_label.clone()),
        Value::Text(p.owner_name.clone()),
        uint(p.params.chain_id),
        uint(u64::from(p.params.cooldown_secs)),
        uint(u64::from(p.params.expiration_secs)),
        uint(p.created_at),
        Value::Bool(p.restored),
    ])
}

fn entry_value(e: &Entry) -> Value {
    Value::Array(vec![
        pairing_value(&e.pairing),
        e.plan_salt
            .map_or(Value::Null, |salt| bytes(salt.as_slice())),
        Value::Bool(e.retired),
    ])
}

fn vault_value(v: &VaultPin) -> Value {
    Value::Array(vec![
        uint(v.chain_id),
        address(v.safe),
        address(v.delay),
        address(v.canceller),
        address(v.guardian),
        address(v.owner),
    ])
}

fn state_value(state: PinState) -> Value {
    match state {
        PinState::Provisional => Value::Array(vec![uint(0)]),
        PinState::Checked => Value::Array(vec![uint(1)]),
        PinState::Inactive { successor } => Value::Array(vec![uint(2), address(successor)]),
    }
}

fn pin_value(p: &Pin) -> Value {
    Value::Array(vec![
        bytes(&p.pairing.0),
        vault_value(&p.vault),
        state_value(p.state),
    ])
}

fn staged_value(s: &Staged) -> Value {
    Value::Array(vec![
        uint(s.vault.chain_id),
        address(s.vault.safe),
        s.safe_nonce
            .map_or(Value::Null, |nonce| bytes(&nonce.to_be_bytes::<32>())),
        Value::Array(
            s.attempts
                .iter()
                .map(|a| {
                    Value::Array(vec![
                        vault_value(&a.pin),
                        a.successor.as_ref().map_or(Value::Null, pairing_value),
                        Value::Bool(a.cosigned),
                    ])
                })
                .collect(),
        ),
    ])
}

fn items(value: &Value) -> Option<&[Value]> {
    match value {
        Value::Array(items) => Some(items),
        _ => None,
    }
}

fn read_uint(value: &Value) -> Option<u64> {
    match value {
        Value::Integer(i) => u64::try_from(*i).ok(),
        _ => None,
    }
}

fn read_u32(value: &Value) -> Option<u32> {
    u32::try_from(read_uint(value)?).ok()
}

fn read_bytes<const N: usize>(value: &Value) -> Option<[u8; N]> {
    match value {
        Value::Bytes(b) => b.as_slice().try_into().ok(),
        _ => None,
    }
}

fn read_address(value: &Value) -> Option<Address> {
    read_bytes::<20>(value).map(Address::from)
}

fn read_text(value: &Value) -> Option<String> {
    match value {
        Value::Text(t) => Some(t.clone()),
        _ => None,
    }
}

fn read_bool(value: &Value) -> Option<bool> {
    match value {
        Value::Bool(b) => Some(*b),
        _ => None,
    }
}

fn read_role(value: &Value) -> Option<VaultRole> {
    match read_uint(value)? {
        0 => Some(VaultRole::Owner),
        1 => Some(VaultRole::Guardian),
        _ => None,
    }
}

fn read_key(value: &Value) -> Option<PairKey> {
    match items(value)? {
        [kind, index] if read_uint(kind)? == 0 => Some(PairKey::Account {
            index: read_u32(index)?,
        }),
        [kind, at] if read_uint(kind)? == 1 => Some(PairKey::Guardian {
            key: GuardianKey::Legacy,
            address: read_address(at)?,
        }),
        [kind, index, at] if read_uint(kind)? == 2 => Some(PairKey::Guardian {
            key: GuardianKey::Tree {
                index: u8::try_from(read_uint(index)?).ok()?,
            },
            address: read_address(at)?,
        }),
        _ => None,
    }
}

fn read_pairing(value: &Value) -> Option<BookPairing> {
    let [
        id,
        role,
        key,
        own,
        peer,
        pubkey,
        label,
        name,
        chain,
        cooldown,
        expiration,
        created,
        restored,
    ] = items(value)?
    else {
        return None;
    };
    Some(BookPairing {
        id: PairingId(read_bytes(id)?),
        role: read_role(role)?,
        key: read_key(key)?,
        own: read_address(own)?,
        peer: read_address(peer)?,
        peer_pubkey: read_bytes(pubkey)?,
        peer_label: read_text(label)?,
        owner_name: read_text(name)?,
        params: PairParams {
            chain_id: read_uint(chain)?,
            cooldown_secs: read_u32(cooldown)?,
            expiration_secs: read_u32(expiration)?,
        },
        created_at: read_uint(created)?,
        restored: read_bool(restored)?,
    })
}

fn read_entry(value: &Value) -> Option<Entry> {
    let [pairing, salt, retired] = items(value)? else {
        return None;
    };
    Some(Entry {
        pairing: read_pairing(pairing)?,
        plan_salt: match salt {
            Value::Null => None,
            other => Some(B256::from(read_bytes::<32>(other)?)),
        },
        retired: read_bool(retired)?,
    })
}

fn read_vault(value: &Value) -> Option<VaultPin> {
    let [chain, safe, delay, canceller, guardian, owner] = items(value)? else {
        return None;
    };
    Some(VaultPin {
        chain_id: read_uint(chain)?,
        safe: read_address(safe)?,
        delay: read_address(delay)?,
        canceller: read_address(canceller)?,
        guardian: read_address(guardian)?,
        owner: read_address(owner)?,
    })
}

fn read_state(value: &Value) -> Option<PinState> {
    match items(value)? {
        [kind] if read_uint(kind)? == 0 => Some(PinState::Provisional),
        [kind] if read_uint(kind)? == 1 => Some(PinState::Checked),
        [kind, successor] if read_uint(kind)? == 2 => Some(PinState::Inactive {
            successor: read_address(successor)?,
        }),
        _ => None,
    }
}

fn read_pin(value: &Value) -> Option<Pin> {
    let [pairing, vault, state] = items(value)? else {
        return None;
    };
    Some(Pin {
        pairing: PairingId(read_bytes(pairing)?),
        vault: read_vault(vault)?,
        state: read_state(state)?,
    })
}

fn read_staged(value: &Value) -> Option<Staged> {
    let [chain, safe, nonce, attempts] = items(value)? else {
        return None;
    };
    let attempts = items(attempts)?
        .iter()
        .map(|attempt| {
            let [pin, successor, cosigned] = items(attempt)? else {
                return None;
            };
            Some(Attempt {
                pin: read_vault(pin)?,
                successor: match successor {
                    Value::Null => None,
                    other => Some(read_pairing(other)?),
                },
                cosigned: read_bool(cosigned)?,
            })
        })
        .collect::<Option<Vec<_>>>()?;
    Some(Staged {
        vault: VaultKey {
            chain_id: read_uint(chain)?,
            safe: read_address(safe)?,
        },
        safe_nonce: match nonce {
            Value::Null => None,
            other => Some(U256::from_be_bytes(read_bytes::<32>(other)?)),
        },
        attempts,
    })
}

fn read_book(value: &Value) -> Option<PairingBook> {
    let [version, pairings, pins, staged] = items(value)? else {
        return None;
    };
    if read_uint(version)? != u64::from(BOOK_VERSION) {
        return None;
    }
    Some(PairingBook {
        pairings: items(pairings)?
            .iter()
            .map(read_entry)
            .collect::<Option<_>>()?,
        pins: items(pins)?.iter().map(read_pin).collect::<Option<_>>()?,
        staged: items(staged)?
            .iter()
            .map(read_staged)
            .collect::<Option<_>>()?,
    })
}

fn pairing_holds(p: &BookPairing) -> bool {
    let key_fits = match (p.role, p.key) {
        (VaultRole::Owner, PairKey::Account { index }) => index <= 0x7fff_ffff,
        (VaultRole::Guardian, PairKey::Guardian { key, address }) => {
            address == p.own
                && match key {
                    GuardianKey::Legacy => true,
                    GuardianKey::Tree { index } => index < GUARDIAN_KEYS,
                }
        }
        _ => false,
    };
    // Only the shape is held here. A key off the curve verifies no signature, so a pairing
    // that holds one refuses everything that needs the other phone, which is the safe side.
    let pubkey_fits = if p.restored {
        p.peer_pubkey == RESTORED_PUBKEY
    } else {
        matches!(p.peer_pubkey.first(), Some(2 | 3))
    };
    // A restored pairing has no label: nothing was exchanged to carry one.
    let label_fits = if p.restored {
        p.peer_label.is_empty()
    } else {
        label_is_plain(&p.peer_label)
    };
    key_fits
        && pubkey_fits
        && label_fits
        && owner_name_is_plain(&p.owner_name)
        && p.own != p.peer
        && !p.own.is_zero()
        && !p.peer.is_zero()
}

/// Every rule a book must keep, checked on every decode and after every transition.
pub(super) fn rules_hold(book: &PairingBook) -> bool {
    let entries = &book.pairings;
    if !entries.iter().all(|e| pairing_holds(&e.pairing))
        || entries
            .iter()
            .any(|e| e.plan_salt.is_some() && (e.pairing.role != VaultRole::Owner || e.retired))
    {
        return false;
    }
    let ids_unique = entries.iter().enumerate().all(|(i, e)| {
        entries
            .iter()
            .skip(i + 1)
            .all(|other| other.pairing.id != e.pairing.id)
    });
    let tree_unique = entries.iter().enumerate().all(|(i, e)| match e.pairing.key {
        PairKey::Guardian {
            key: GuardianKey::Tree { index },
            ..
        } => entries
            .iter()
            .skip(i + 1)
            .all(|other| !matches!(other.pairing.key, PairKey::Guardian { key: GuardianKey::Tree { index: o }, .. } if o == index)),
        _ => true,
    });
    let one_per_peer = entries.iter().enumerate().all(|(i, e)| {
        e.retired
            || entries.iter().skip(i + 1).all(|other| {
                other.retired
                    || other.pairing.role != e.pairing.role
                    || other.pairing.peer != e.pairing.peer
            })
    });
    let guardian_keys_unique = entries.iter().enumerate().all(|(i, e)| {
        e.retired
            || e.pairing.role != VaultRole::Guardian
            || entries.iter().skip(i + 1).all(|other| {
                other.retired
                    || other.pairing.role != VaultRole::Guardian
                    || other.pairing.own != e.pairing.own
            })
    });
    if !ids_unique || !tree_unique || !one_per_peer || !guardian_keys_unique {
        return false;
    }
    let role_of = |id: &PairingId| {
        entries
            .iter()
            .find(|e| e.pairing.id == *id)
            .map(|e| (e.pairing.role, e))
    };
    let mut owned = 0usize;
    let mut guarded = 0usize;
    let mut inactive = 0usize;
    for (i, pin) in book.pins.iter().enumerate() {
        let Some((role, entry)) = role_of(&pin.pairing) else {
            return false;
        };
        if pin.state.is_active() {
            // A pin under a retired pairing, or one not between the pairing's two ends, was not
            // written by these transitions.
            if entry.retired || !entry.pairing.fits(&pin.vault) {
                return false;
            }
            let key = pin.key();
            if book
                .pins
                .iter()
                .skip(i + 1)
                .any(|other| other.is_active_for(key))
            {
                return false;
            }
            match role {
                VaultRole::Owner => owned += 1,
                VaultRole::Guardian => guarded += 1,
            }
        } else {
            inactive += 1;
        }
    }
    let waiting = entries
        .iter()
        .filter(|e| {
            e.pairing.role == VaultRole::Guardian
                && !e.retired
                && !book
                    .pins
                    .iter()
                    .any(|p| p.pairing == e.pairing.id && p.state.is_active())
        })
        .count();
    // Pairing again as an owner drops the earlier pairing that never reached a vault, so at most
    // one waits; with the pin limits this also bounds the number of entries.
    let pending_owners = entries
        .iter()
        .filter(|e| {
            e.pairing.role == VaultRole::Owner
                && !e.retired
                && !book.pins.iter().any(|p| p.pairing == e.pairing.id)
        })
        .count();
    let retired_hold_pins = entries
        .iter()
        .filter(|e| e.retired)
        .all(|e| book.pins.iter().any(|p| p.pairing == e.pairing.id));
    let provisional_owned = book
        .pins
        .iter()
        .filter(|p| {
            p.state == PinState::Provisional
                && role_of(&p.pairing).is_some_and(|(role, _)| role == VaultRole::Owner)
        })
        .count();
    if owned > MAX_OWNED_VAULTS
        || guarded + waiting > MAX_GUARDED_VAULTS
        || inactive > MAX_INACTIVE_PINS
        || provisional_owned > 1
        || pending_owners > 1
        || !retired_hold_pins
    {
        return false;
    }
    book.staged.iter().enumerate().all(|(i, s)| {
        let Some(pin) = book
            .pins
            .iter()
            .find(|p| p.is_active_for(s.vault) && p.state == PinState::Checked)
        else {
            return false;
        };
        let Some((role, _)) = role_of(&pin.pairing) else {
            return false;
        };
        let attempts_fit = s.attempts.iter().all(|a| {
            a.pin.chain_id == s.vault.chain_id
                && a.pin.safe == s.vault.safe
                && a.pin.delay == pin.vault.delay
                && a.pin.owner == pin.vault.owner
                && match (&a.successor, role) {
                    (Some(successor), VaultRole::Owner) => {
                        pairing_holds(successor)
                            && successor.role == VaultRole::Owner
                            && successor.peer == a.pin.guardian
                            && successor.own == pin.vault.owner
                    }
                    (None, _) => true,
                    (Some(_), VaultRole::Guardian) => false,
                }
        });
        let cancellers_unique = s.attempts.iter().enumerate().all(|(j, a)| {
            s.attempts
                .iter()
                .skip(j + 1)
                .all(|b| b.pin.canceller != a.pin.canceller)
        });
        !s.attempts.is_empty()
            && s.attempts.len() <= MAX_ATTEMPTS
            && attempts_fit
            && cancellers_unique
            && book.staged.iter().skip(i + 1).all(|o| o.vault != s.vault)
    })
}
