//! Conversion of the pairing record native code kept before the book: one peer, up to four
//! pins, and at most one staged guardian replacement. It reads the record exactly as the native
//! reader did, field types and all, and refuses anything that reader would have refused.

use alloy_primitives::{Address, B256, U256};
use serde_json::{Map, Value};

use super::{
    Attempt, BookError, BookPairing, Entry, GuardianKey, PairKey, PairingBook, PairingId, Pin,
    PinState, RESTORED_PUBKEY, Staged, VaultKey, VaultPin, VaultRole, restored_id,
};
use crate::pairing::PairParams;
use crate::vault::{COOLDOWNS_SECS, DELAY_EXPIRATION_SECS};

const OLD_MAX_VAULTS: usize = 4;
const OLD_MAX_ATTEMPTS: usize = 8;
const MAX_INSERTS_CHARS: usize = 11_000;
const MAX_ACCOUNT: u64 = 0x7fff_ffff;
/// The record kept no cooldown with a pin made without a pairing; this is the one the app
/// assumed for such a vault when it read it.
const UNKNOWN_COOLDOWN_SECS: u32 = COOLDOWNS_SECS[1];

type Fields = Map<String, Value>;

struct OldPeer {
    role: VaultRole,
    own: Address,
    peer: Address,
    peer_label: String,
    params: PairParams,
    created_at: u64,
    account: u32,
    peer_pubkey: [u8; 33],
    transcript: [u8; 32],
    plan_salt: Option<B256>,
}

struct OldRecord {
    peer: Option<OldPeer>,
    vaults: Vec<VaultPin>,
    provisional: Vec<String>,
    replacement: Option<VaultPin>,
    successor: Option<OldPeer>,
    cosigned: bool,
    staged_nonce: Option<U256>,
    superseded: Vec<(VaultPin, bool)>,
}

fn text<'a>(fields: &'a Fields, name: &str) -> Option<&'a str> {
    fields.get(name)?.as_str()
}

fn optional_text<'a>(fields: &'a Fields, name: &str) -> Option<Option<&'a str>> {
    match fields.get(name) {
        None => Some(None),
        Some(value) => value.as_str().map(Some),
    }
}

fn optional_object<'a>(fields: &'a Fields, name: &str) -> Option<Option<&'a Fields>> {
    match fields.get(name) {
        None => Some(None),
        Some(value) => value.as_object().map(Some),
    }
}

fn optional_array<'a>(fields: &'a Fields, name: &str) -> Option<Option<&'a Vec<Value>>> {
    match fields.get(name) {
        None => Some(None),
        Some(value) => value.as_array().map(Some),
    }
}

fn optional_bool(fields: &Fields, name: &str) -> Option<bool> {
    match fields.get(name) {
        None => Some(false),
        Some(value) => value.as_bool(),
    }
}

/// One to twenty ASCII digits, as the native reader took them; a number that does not fit is
/// refused, never wrapped.
fn number(value: &str) -> Option<u64> {
    if value.is_empty() || value.len() > 20 || !value.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

fn seconds(value: &str) -> Option<u32> {
    u32::try_from(number(value)?).ok()
}

fn address(value: &str) -> Option<Address> {
    let digits = value.strip_prefix("0x")?;
    if digits.len() != 40 || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    value.parse().ok()
}

/// Lower-case hex of exactly `N` bytes.
fn lower_hex<const N: usize>(value: &str) -> Option<[u8; N]> {
    if value.len() != 2 * N
        || !value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return None;
    }
    alloy_primitives::hex::decode(value).ok()?.try_into().ok()
}

fn read_pin(value: &Value) -> Option<VaultPin> {
    let fields = value.as_object()?;
    Some(VaultPin {
        chain_id: number(text(fields, "chainId")?)?,
        safe: address(text(fields, "safe")?)?,
        delay: address(text(fields, "delay")?)?,
        canceller: address(text(fields, "canceller")?)?,
        guardian: address(text(fields, "guardian")?)?,
        owner: address(text(fields, "owner")?)?,
    })
}

fn read_peer(fields: &Fields) -> Option<OldPeer> {
    let role = match text(fields, "role")? {
        "main" => VaultRole::Owner,
        "guardian" => VaultRole::Guardian,
        _ => return None,
    };
    let account = number(text(fields, "account")?)?;
    let pubkey = text(fields, "peerPubkey")?;
    if !(pubkey.starts_with("02") || pubkey.starts_with("03")) {
        return None;
    }
    let salt = optional_text(fields, "planSalt")?.unwrap_or_default();
    Some(OldPeer {
        role,
        own: address(text(fields, "own")?)?,
        peer: address(text(fields, "peer")?)?,
        peer_label: text(fields, "peerLabel")?.to_owned(),
        params: PairParams {
            chain_id: number(text(fields, "chainId")?)?,
            cooldown_secs: seconds(text(fields, "cooldownSecs")?)?,
            expiration_secs: seconds(text(fields, "expirationSecs")?)?,
        },
        created_at: number(text(fields, "createdAt")?)?,
        account: u32::try_from(account)
            .ok()
            .filter(|a| u64::from(*a) <= MAX_ACCOUNT)?,
        peer_pubkey: lower_hex::<33>(pubkey)?,
        transcript: lower_hex::<32>(text(fields, "transcript")?)?,
        plan_salt: if salt.is_empty() {
            None
        } else {
            Some(B256::from(lower_hex::<32>(salt)?))
        },
    })
}

fn key_of(pin: &VaultPin) -> String {
    format!("{}:{}", pin.chain_id, pin.safe.to_string().to_lowercase())
}

fn is_base64(value: &str) -> bool {
    let body = value.trim_end_matches('=');
    value.len() - body.len() <= 2
        && body
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

fn read_record(section: &Fields) -> Option<OldRecord> {
    let vaults = optional_array(section, "vaults")?
        .map(|list| list.iter().map(read_pin).collect::<Option<Vec<_>>>())
        .unwrap_or(Some(Vec::new()))?;
    if vaults.len() > OLD_MAX_VAULTS {
        return None;
    }
    let peer = match optional_object(section, "peer")? {
        Some(fields) => Some(read_peer(fields)?),
        None => None,
    };
    let successor = match optional_object(section, "successor")? {
        Some(fields) => Some(read_peer(fields)?),
        None => None,
    };
    let inserts = optional_text(section, "filterInserts")?.unwrap_or_default();
    if inserts.len() > MAX_INSERTS_CHARS || !is_base64(inserts) {
        return None;
    }
    let provisional = optional_array(section, "provisional")?
        .map(|list| {
            list.iter()
                .map(|v| v.as_str().map(str::to_owned))
                .collect::<Option<Vec<_>>>()
        })
        .unwrap_or(Some(Vec::new()))?;
    let unique = provisional
        .iter()
        .enumerate()
        .all(|(i, k)| !provisional.iter().skip(i + 1).any(|o| o == k));
    if !unique
        || !provisional
            .iter()
            .all(|k| vaults.iter().any(|v| key_of(v) == *k))
    {
        return None;
    }
    let replacement = match optional_object(section, "replacement")? {
        Some(fields) => Some(read_pin(&Value::Object(fields.clone()))?),
        None => None,
    };
    if replacement
        .as_ref()
        .is_some_and(|r| !vaults.iter().any(|v| key_of(v) == key_of(r)))
    {
        return None;
    }
    let cosigned = optional_bool(section, "cosigned")?;
    if cosigned && replacement.is_none() {
        return None;
    }
    let staged_nonce = match optional_text(section, "stagedNonce")?.unwrap_or_default() {
        "" => None,
        nonce => {
            let canonical = nonce == "0" || !nonce.starts_with('0');
            if !canonical || !nonce.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            Some(U256::from_str_radix(nonce, 10).ok()?)
        }
    };
    let superseded = optional_array(section, "superseded")?
        .map(|list| {
            list.iter()
                .map(|entry| {
                    let fields = entry.as_object()?;
                    Some((read_pin(entry)?, optional_bool(fields, "cosigned")?))
                })
                .collect::<Option<Vec<_>>>()
        })
        .unwrap_or(Some(Vec::new()))?;
    if superseded.len() >= OLD_MAX_ATTEMPTS {
        return None;
    }
    if !superseded.is_empty() {
        let latest = replacement.as_ref()?;
        if !superseded
            .iter()
            .all(|(pin, _)| key_of(pin) == key_of(latest) && pin.canceller != latest.canceller)
        {
            return None;
        }
    }
    Some(OldRecord {
        peer,
        vaults,
        provisional,
        replacement,
        successor,
        cosigned,
        staged_nonce,
        superseded,
    })
}

fn pairing_of(old: &OldPeer) -> BookPairing {
    let restored = old.transcript == [0; 32] && old.peer_pubkey == RESTORED_PUBKEY;
    BookPairing {
        id: if restored {
            restored_id(old.role, old.own, old.peer)
        } else {
            PairingId(old.transcript)
        },
        role: old.role,
        key: match old.role {
            VaultRole::Owner => PairKey::Account { index: old.account },
            VaultRole::Guardian => PairKey::Guardian {
                key: GuardianKey::Legacy,
                address: old.own,
            },
        },
        own: old.own,
        peer: old.peer,
        peer_pubkey: old.peer_pubkey,
        peer_label: old.peer_label.clone(),
        owner_name: String::new(),
        params: old.params,
        created_at: old.created_at,
        restored,
    }
}

/// A pairing for a pin the record kept without one, after the owner found its vault again from
/// the seed. Its terms are those of the vault; no key was exchanged.
fn restored_owner(pin: &VaultPin, account: u32) -> BookPairing {
    BookPairing {
        id: restored_id(VaultRole::Owner, pin.owner, pin.guardian),
        role: VaultRole::Owner,
        key: PairKey::Account { index: account },
        own: pin.owner,
        peer: pin.guardian,
        peer_pubkey: RESTORED_PUBKEY,
        peer_label: String::new(),
        owner_name: String::new(),
        params: PairParams {
            chain_id: pin.chain_id,
            cooldown_secs: UNKNOWN_COOLDOWN_SECS,
            expiration_secs: DELAY_EXPIRATION_SECS,
        },
        created_at: 0,
        restored: true,
    }
}

fn build(old: &OldRecord, accounts: &[Address]) -> Option<PairingBook> {
    let mut book = PairingBook::empty();
    let main = old.peer.as_ref().map(pairing_of);
    if let Some(pairing) = &main {
        book.pairings.push(Entry {
            pairing: pairing.clone(),
            plan_salt: old
                .peer
                .as_ref()
                .and_then(|p| p.plan_salt)
                .filter(|_| pairing.role == VaultRole::Owner),
            retired: false,
        });
    }
    for pin in &old.vaults {
        let provisional = old.provisional.contains(&key_of(pin));
        let state = if provisional {
            PinState::Provisional
        } else {
            PinState::Checked
        };
        let holder = match &main {
            Some(p) if p.fits(pin) => Pin {
                pairing: p.id,
                vault: *pin,
                state,
            },
            // A vault this guardian handed to a new guardian: kept, but no longer guarded.
            Some(p) if p.role == VaultRole::Guardian && pin.owner == p.peer && !provisional => {
                Pin {
                    pairing: p.id,
                    vault: *pin,
                    state: PinState::Inactive {
                        successor: pin.guardian,
                    },
                }
            }
            _ => {
                // Past the owner accounts the wallet list could never sign for the vault.
                let account = accounts
                    .iter()
                    .position(|a| *a == pin.owner)
                    .and_then(|account| u32::try_from(account).ok())
                    .filter(|account| *account < super::OWNER_ACCOUNTS)?;
                let restored = restored_owner(pin, account);
                if book.entry(&restored.id).is_none() {
                    book.pairings.push(Entry {
                        pairing: restored.clone(),
                        plan_salt: None,
                        retired: false,
                    });
                }
                Pin {
                    pairing: restored.id,
                    vault: *pin,
                    state,
                }
            }
        };
        book.pins.push(holder);
    }
    book.retire_idle();
    let successor = old.successor.as_ref().map(pairing_of);
    if let Some(latest) = old.replacement {
        let attempt = |pin: VaultPin, cosigned: bool| Attempt {
            pin,
            successor: successor.clone().filter(|s| {
                s.peer == pin.guardian && main.as_ref().is_some_and(|m| m.role == VaultRole::Owner)
            }),
            cosigned,
        };
        let mut attempts: Vec<Attempt> = old
            .superseded
            .iter()
            .map(|(pin, cosigned)| attempt(*pin, *cosigned))
            .collect();
        attempts.push(attempt(latest, old.cosigned));
        book.staged.push(Staged {
            vault: VaultKey {
                chain_id: latest.chain_id,
                safe: latest.safe,
            },
            safe_nonce: old.staged_nonce,
            attempts,
        });
    }
    // A pairing made with a new guardian before any replacement was staged stays usable for
    // staging one.
    if let Some(s) = successor
        && main.as_ref().is_some_and(|m| m.role == VaultRole::Owner)
        && old.replacement.is_none()
        && book.entry(&s.id).is_none()
    {
        book.pairings.push(Entry {
            pairing: s,
            plan_salt: None,
            retired: false,
        });
    }
    Some(book)
}

/// The pins the record let the core sign for: every pin on an owner, and on a guardian only
/// those that still name it.
fn signing_pins(old: &OldRecord) -> Vec<VaultPin> {
    old.vaults
        .iter()
        .filter(|pin| match &old.peer {
            Some(p) if p.role == VaultRole::Guardian => pin.guardian == p.own,
            _ => true,
        })
        .copied()
        .collect()
}

pub(super) fn convert(json: &[u8], accounts: &[Address]) -> Result<PairingBook, BookError> {
    let value: Value = serde_json::from_slice(json).map_err(|_| BookError::Unreadable)?;
    let section = value.as_object().ok_or(BookError::Unreadable)?;
    let old = read_record(section).ok_or(BookError::Unreadable)?;
    let book = build(&old, accounts).ok_or(BookError::Unreadable)?;
    // The book replaces the record only if it reads back as itself and signs for exactly the
    // vaults the record signed for.
    let reread = PairingBook::decode(&book.encode())?;
    if reread != book
        || reread
            .vault_refs()
            .into_iter()
            .map(VaultPin::from)
            .collect::<Vec<_>>()
            != signing_pins(&old)
    {
        return Err(BookError::Unreadable);
    }
    Ok(reread)
}
