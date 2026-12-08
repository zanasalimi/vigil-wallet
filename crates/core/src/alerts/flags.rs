//! The body of a verified `GET /v1/flags` response, parsed strictly.
//!
//! The server signs the page, so a well-formed page is not a hostile one, but the parser still
//! treats it as untrusted: sizes are bounded, duplicate keys are refused and every identifier
//! has one spelling. Facts are advisory. A flag whose facts do not fit its kind keeps its
//! identity and loses its facts, because dropping the flag would hide an attack and keeping the
//! facts would show numbers nobody checked.

use std::str::FromStr;

use alloy_primitives::{Address, B256, U256};
use serde_json::{Map, Value};

use crate::decode::strict_json;

/// Flags in one page, as the contract promises.
pub const MAX_FLAGS: usize = 500;
/// One head per chain the watcher follows; far above the chains Vigil supports.
pub const MAX_WATCHER_HEADS: usize = 64;
/// The signed envelope is capped at 1 MiB by the verifier; a page of 500 flags is far smaller.
pub const MAX_BODY_LEN: usize = 1024 * 1024;

const MAX_NUMBER_DIGITS: usize = 20;
const MAX_REFERENCE_LEN: usize = 64;
const MAX_VALUE_TEXT_LEN: usize = 128;
const MAX_U256_DIGITS: usize = 78;
const ADDRESS_LEN: usize = 42;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum FlagsError {
    #[error("the flag feed is not well formed")]
    Malformed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlagKind {
    ProxyUpgrade,
    OwnershipChange,
    TransferBurst,
    HackedList,
    VaultTxQueued,
    VaultConfigChange,
    VaultNoExpiry,
    /// A kind this build does not know. It is never dropped: a vault alert shows it as Red and
    /// a wake treats it as a hit.
    Unknown,
}

impl FlagKind {
    fn from_wire(text: &str) -> Self {
        match text {
            "proxy_upgrade" => Self::ProxyUpgrade,
            "ownership_change" => Self::OwnershipChange,
            "transfer_burst" => Self::TransferBurst,
            "hacked_list" => Self::HackedList,
            "vault_tx_queued" => Self::VaultTxQueued,
            "vault_config_change" => Self::VaultConfigChange,
            "vault_no_expiry" => Self::VaultNoExpiry,
            _ => Self::Unknown,
        }
    }

    /// Flags about a Safe and its Delay. They concern only the persona that owns the vault, but
    /// they wake every install, because the filter never holds a vault address.
    #[must_use]
    pub const fn is_vault(self) -> bool {
        matches!(
            self,
            Self::VaultTxQueued | Self::VaultConfigChange | Self::VaultNoExpiry
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum FlagSeverity {
    Caution,
    Red,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VaultChange {
    DelayCooldownSet,
    DelayExpirationSet,
    DelayNonceSet,
    DelayModuleEnabled,
    DelayModuleDisabled,
    DelayOwnerChanged,
    SafeOwnerAdded,
    SafeOwnerRemoved,
    SafeThresholdChanged,
    SafeModuleEnabled,
    SafeModuleDisabled,
    SafeGuardChanged,
    SafeFallbackChanged,
    /// A change this build does not know; read as the worst case.
    Unknown,
}

impl VaultChange {
    fn from_wire(text: &str) -> Self {
        match text {
            "delay_cooldown_set" => Self::DelayCooldownSet,
            "delay_expiration_set" => Self::DelayExpirationSet,
            "delay_nonce_set" => Self::DelayNonceSet,
            "delay_module_enabled" => Self::DelayModuleEnabled,
            "delay_module_disabled" => Self::DelayModuleDisabled,
            "delay_owner_changed" => Self::DelayOwnerChanged,
            "safe_owner_added" => Self::SafeOwnerAdded,
            "safe_owner_removed" => Self::SafeOwnerRemoved,
            "safe_threshold_changed" => Self::SafeThresholdChanged,
            "safe_module_enabled" => Self::SafeModuleEnabled,
            "safe_module_disabled" => Self::SafeModuleDisabled,
            "safe_guard_changed" => Self::SafeGuardChanged,
            "safe_fallback_changed" => Self::SafeFallbackChanged,
            _ => Self::Unknown,
        }
    }

    /// The change's wire name, used to tell two alerts on one vault apart.
    #[must_use]
    pub const fn wire_name(self) -> &'static str {
        match self {
            Self::DelayCooldownSet => "delay_cooldown_set",
            Self::DelayExpirationSet => "delay_expiration_set",
            Self::DelayNonceSet => "delay_nonce_set",
            Self::DelayModuleEnabled => "delay_module_enabled",
            Self::DelayModuleDisabled => "delay_module_disabled",
            Self::DelayOwnerChanged => "delay_owner_changed",
            Self::SafeOwnerAdded => "safe_owner_added",
            Self::SafeOwnerRemoved => "safe_owner_removed",
            Self::SafeThresholdChanged => "safe_threshold_changed",
            Self::SafeModuleEnabled => "safe_module_enabled",
            Self::SafeModuleDisabled => "safe_module_disabled",
            Self::SafeGuardChanged => "safe_guard_changed",
            Self::SafeFallbackChanged => "safe_fallback_changed",
            Self::Unknown => "unknown",
        }
    }
}

/// What the server says about a flag, by kind. Advisory: the app reads the chain before it
/// shows a number or a vault state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FlagFacts {
    /// Unknown kind, or facts that did not fit the kind.
    Unspecified,
    HackedList {
        reference: String,
    },
    TransferBurst {
        victims: u32,
        window_seconds: u64,
        recipients: u32,
    },
    ProxyUpgrade {
        previous_implementation: Option<Address>,
        new_implementation: Option<Address>,
    },
    OwnershipChange {
        previous_owner: Address,
        new_owner: Address,
    },
    VaultTxQueued {
        delay_module: Address,
        queue_nonce: U256,
        queued_at: u64,
        tx_hash: B256,
        to: Address,
        value: U256,
        /// 0 call, 1 delegate call.
        operation: u8,
    },
    VaultConfigChange {
        delay_module: Address,
        change: VaultChange,
        /// The new value as the watcher printed it: seconds, a nonce, a threshold or an address.
        value: Option<String>,
    },
    VaultNoExpiry {
        delay_module: Address,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Flag {
    /// Position in the feed; strictly increasing within a page.
    pub id: u64,
    pub chain_id: u64,
    pub address: Address,
    pub kind: FlagKind,
    pub severity: FlagSeverity,
    pub block_number: u64,
    /// `YYYY-MM-DDTHH:MM:SSZ`.
    pub published_at: String,
    pub facts: FlagFacts,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WatcherHead {
    pub chain_id: u64,
    pub block_number: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FlagPage {
    pub flags: Vec<Flag>,
    /// The cursor to send as `since`: decimal digits.
    pub next: String,
    pub has_more: bool,
    pub watcher_head: Vec<WatcherHead>,
}

/// Parses the body of a response whose signature has already been verified.
///
/// # Errors
///
/// `Malformed` for anything that is not exactly a page: bad JSON, duplicate keys, too many
/// flags or heads, a field of the wrong type or shape, ids that do not increase.
pub fn parse_flags_body(body: &[u8]) -> Result<FlagPage, FlagsError> {
    if body.len() > MAX_BODY_LEN {
        return Err(FlagsError::Malformed);
    }
    let root = strict_json::parse_bounded(body, MAX_FLAGS).ok_or(FlagsError::Malformed)?;
    let root = root.as_object().ok_or(FlagsError::Malformed)?;
    let raw_flags = root
        .get("flags")
        .and_then(Value::as_array)
        .ok_or(FlagsError::Malformed)?;
    if raw_flags.len() > MAX_FLAGS {
        return Err(FlagsError::Malformed);
    }
    let mut flags: Vec<Flag> = Vec::with_capacity(raw_flags.len());
    for raw in raw_flags {
        let flag = parse_flag(raw).ok_or(FlagsError::Malformed)?;
        if flags.last().is_some_and(|last| last.id >= flag.id) {
            return Err(FlagsError::Malformed);
        }
        flags.push(flag);
    }
    let next = root
        .get("next")
        .and_then(Value::as_str)
        .filter(|text| decimal_u64(text).is_some())
        .ok_or(FlagsError::Malformed)?
        .to_owned();
    let has_more = root
        .get("has_more")
        .and_then(Value::as_bool)
        .ok_or(FlagsError::Malformed)?;
    let watcher_head = match root.get("watcher_head") {
        None => Vec::new(),
        Some(value) => parse_heads(value).ok_or(FlagsError::Malformed)?,
    };
    Ok(FlagPage {
        flags,
        next,
        has_more,
        watcher_head,
    })
}

fn parse_heads(value: &Value) -> Option<Vec<WatcherHead>> {
    let items = value.as_array()?;
    if items.len() > MAX_WATCHER_HEADS {
        return None;
    }
    items
        .iter()
        .map(|item| {
            let item = item.as_object()?;
            Some(WatcherHead {
                chain_id: number_field(item, "chain_id")?,
                block_number: number_field(item, "block_number")?,
            })
        })
        .collect()
}

fn parse_flag(value: &Value) -> Option<Flag> {
    let row = value.as_object()?;
    let kind = FlagKind::from_wire(row.get("kind")?.as_str()?);
    let severity = match row.get("severity")?.as_str()? {
        "caution" => FlagSeverity::Caution,
        // An unknown severity reads as the worse one.
        _ => FlagSeverity::Red,
    };
    let published_at = row.get("published_at")?.as_str()?;
    if !is_timestamp(published_at) {
        return None;
    }
    Some(Flag {
        id: number_field(row, "id")?,
        chain_id: number_field(row, "chain_id")?,
        address: address(row.get("address")?.as_str()?)?,
        kind,
        severity,
        block_number: number_field(row, "block_number")?,
        published_at: published_at.to_owned(),
        facts: parse_facts(kind, row.get("facts")),
    })
}

fn number_field(row: &Map<String, Value>, key: &str) -> Option<u64> {
    decimal_u64(row.get(key)?.as_str()?)
}

/// Digits only, no sign, no leading zeros, at most 20 characters, fits in `u64`.
fn decimal_u64(text: &str) -> Option<u64> {
    if text.is_empty()
        || text.len() > MAX_NUMBER_DIGITS
        || !text.bytes().all(|byte| byte.is_ascii_digit())
        || (text.len() > 1 && text.starts_with('0'))
    {
        return None;
    }
    text.parse().ok()
}

fn decimal_u256(text: &str) -> Option<U256> {
    if text.is_empty()
        || text.len() > MAX_U256_DIGITS
        || !text.bytes().all(|byte| byte.is_ascii_digit())
        || (text.len() > 1 && text.starts_with('0'))
    {
        return None;
    }
    U256::from_str_radix(text, 10).ok()
}

/// `0x` and 40 hex digits. Mixed case must be the EIP-55 spelling; all one case is accepted
/// and compared case-insensitively later.
fn address(text: &str) -> Option<Address> {
    if text.len() != ADDRESS_LEN {
        return None;
    }
    let parsed = Address::from_str(text).ok()?;
    let digits = text.get(2..)?;
    let mixed = digits.bytes().any(|b| b.is_ascii_uppercase())
        && digits.bytes().any(|b| b.is_ascii_lowercase());
    (!mixed || parsed.to_checksum(None) == text).then_some(parsed)
}

fn is_timestamp(text: &str) -> bool {
    let bytes = text.as_bytes();
    if bytes.len() != 20 {
        return false;
    }
    let digit = |at: usize| {
        bytes
            .get(at)
            .filter(|b| b.is_ascii_digit())
            .map(|b| b - b'0')
    };
    let pair = |at: usize| Some(digit(at)? * 10 + digit(at + 1)?);
    let separators = [
        (4, b'-'),
        (7, b'-'),
        (10, b'T'),
        (13, b':'),
        (16, b':'),
        (19, b'Z'),
    ];
    separators
        .iter()
        .all(|(at, expected)| bytes.get(*at) == Some(expected))
        && [0, 1, 2, 3].iter().all(|at| digit(*at).is_some())
        && pair(5).is_some_and(|month| (1..=12).contains(&month))
        && pair(8).is_some_and(|day| (1..=31).contains(&day))
        && pair(11).is_some_and(|hour| hour < 24)
        && pair(14).is_some_and(|minute| minute < 60)
        && pair(17).is_some_and(|second| second < 61)
}

fn parse_facts(kind: FlagKind, value: Option<&Value>) -> FlagFacts {
    let Some(facts) = value.and_then(Value::as_object) else {
        return FlagFacts::Unspecified;
    };
    let parsed = match kind {
        FlagKind::HackedList => hacked_list(facts),
        FlagKind::TransferBurst => transfer_burst(facts),
        FlagKind::ProxyUpgrade => proxy_upgrade(facts),
        FlagKind::OwnershipChange => ownership_change(facts),
        FlagKind::VaultTxQueued => vault_tx_queued(facts),
        FlagKind::VaultConfigChange => vault_config_change(facts),
        FlagKind::VaultNoExpiry => vault_no_expiry(facts),
        FlagKind::Unknown => None,
    };
    parsed.unwrap_or(FlagFacts::Unspecified)
}

fn address_field(facts: &Map<String, Value>, key: &str) -> Option<Address> {
    address(facts.get(key)?.as_str()?)
}

/// `null` is a valid answer ("no implementation"); a missing key is not.
fn optional_address(facts: &Map<String, Value>, key: &str) -> Option<Option<Address>> {
    match facts.get(key)? {
        Value::Null => Some(None),
        Value::String(text) => address(text).map(Some),
        _ => None,
    }
}

/// A JSON integer; a float such as `3.0` or a string is refused.
fn count_field(facts: &Map<String, Value>, key: &str) -> Option<u64> {
    facts.get(key)?.as_u64()
}

fn hacked_list(facts: &Map<String, Value>) -> Option<FlagFacts> {
    let reference = facts.get("reference")?.as_str()?;
    let valid = !reference.is_empty()
        && reference.len() <= MAX_REFERENCE_LEN
        && reference
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    valid.then(|| FlagFacts::HackedList {
        reference: reference.to_owned(),
    })
}

fn transfer_burst(facts: &Map<String, Value>) -> Option<FlagFacts> {
    Some(FlagFacts::TransferBurst {
        victims: u32::try_from(count_field(facts, "victims")?).ok()?,
        window_seconds: count_field(facts, "window_seconds")?,
        recipients: u32::try_from(count_field(facts, "recipients")?).ok()?,
    })
}

fn proxy_upgrade(facts: &Map<String, Value>) -> Option<FlagFacts> {
    Some(FlagFacts::ProxyUpgrade {
        previous_implementation: optional_address(facts, "previous_implementation")?,
        new_implementation: optional_address(facts, "new_implementation")?,
    })
}

fn ownership_change(facts: &Map<String, Value>) -> Option<FlagFacts> {
    Some(FlagFacts::OwnershipChange {
        previous_owner: address_field(facts, "previous_owner")?,
        new_owner: address_field(facts, "new_owner")?,
    })
}

fn vault_tx_queued(facts: &Map<String, Value>) -> Option<FlagFacts> {
    let operation = u8::try_from(count_field(facts, "operation")?)
        .ok()
        .filter(|operation| *operation <= 1)?;
    Some(FlagFacts::VaultTxQueued {
        delay_module: address_field(facts, "delay_module")?,
        queue_nonce: decimal_u256(facts.get("queue_nonce")?.as_str()?)?,
        queued_at: decimal_u64(facts.get("queued_at")?.as_str()?)?,
        tx_hash: tx_hash(facts.get("tx_hash")?.as_str()?)?,
        to: address_field(facts, "to")?,
        value: decimal_u256(facts.get("value")?.as_str()?)?,
        operation,
    })
}

/// 64 hex digits, as the watcher prints the Delay's stored hash; a `0x` prefix is tolerated.
fn tx_hash(text: &str) -> Option<B256> {
    let digits = text.strip_prefix("0x").unwrap_or(text);
    if digits.len() != 64 || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    B256::from_str(digits).ok()
}

fn vault_config_change(facts: &Map<String, Value>) -> Option<FlagFacts> {
    let value = match facts.get("value") {
        None | Some(Value::Null) => None,
        Some(Value::String(text)) if text.len() <= MAX_VALUE_TEXT_LEN => Some(text.clone()),
        Some(_) => return None,
    };
    Some(FlagFacts::VaultConfigChange {
        delay_module: address_field(facts, "delay_module")?,
        change: VaultChange::from_wire(facts.get("change")?.as_str()?),
        value,
    })
}

fn vault_no_expiry(facts: &Map<String, Value>) -> Option<FlagFacts> {
    Some(FlagFacts::VaultNoExpiry {
        delay_module: address_field(facts, "delay_module")?,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const SAFE: &str = "0x52908400098527886E0F7030069857D2E4169EE7";
    const DELAY: &str = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

    fn flag(kind: &str, facts: Value) -> Value {
        json!({
            "id": "1", "chain_id": "84532", "address": SAFE, "kind": kind,
            "severity": "red", "block_number": "7311920",
            "published_at": "2026-12-08T10:00:00Z", "facts": facts,
        })
    }

    fn page(flags: Vec<Value>) -> Vec<u8> {
        json!({
            "flags": flags, "next": "1", "has_more": false,
            "watcher_head": [{"chain_id": "84532", "block_number": "7311925"}],
        })
        .to_string()
        .into_bytes()
    }

    fn only(flags: Vec<Value>) -> Result<Flag, FlagsError> {
        parse_flags_body(&page(flags)).map(|page| page.flags.into_iter().next().unwrap())
    }

    #[test]
    fn a_page_keeps_every_field() {
        let parsed = parse_flags_body(&page(vec![flag(
            "transfer_burst",
            json!({"victims": 31, "window_seconds": 240, "recipients": 2}),
        )]))
        .unwrap();
        assert_eq!(parsed.next, "1");
        assert!(!parsed.has_more);
        assert_eq!(
            parsed.watcher_head,
            vec![WatcherHead {
                chain_id: 84_532,
                block_number: 7_311_925
            }]
        );
        let flag = &parsed.flags[0];
        assert_eq!(flag.id, 1);
        assert_eq!(flag.chain_id, 84_532);
        assert_eq!(flag.address, Address::from_str(SAFE).unwrap());
        assert_eq!(flag.kind, FlagKind::TransferBurst);
        assert_eq!(flag.severity, FlagSeverity::Red);
        assert_eq!(flag.block_number, 7_311_920);
        assert_eq!(flag.published_at, "2026-12-08T10:00:00Z");
        assert_eq!(
            flag.facts,
            FlagFacts::TransferBurst {
                victims: 31,
                window_seconds: 240,
                recipients: 2
            }
        );
    }

    #[test]
    fn every_kind_reads_its_documented_facts() {
        let hash = "9c1d".repeat(16);
        let cases = [
            (
                "hacked_list",
                json!({"reference": "exploit-2026-12"}),
                FlagFacts::HackedList {
                    reference: "exploit-2026-12".into(),
                },
            ),
            (
                "proxy_upgrade",
                json!({"previous_implementation": null, "new_implementation": DELAY}),
                FlagFacts::ProxyUpgrade {
                    previous_implementation: None,
                    new_implementation: Some(Address::from_str(DELAY).unwrap()),
                },
            ),
            (
                "ownership_change",
                json!({"previous_owner": SAFE, "new_owner": DELAY}),
                FlagFacts::OwnershipChange {
                    previous_owner: Address::from_str(SAFE).unwrap(),
                    new_owner: Address::from_str(DELAY).unwrap(),
                },
            ),
            (
                "vault_tx_queued",
                json!({"delay_module": DELAY, "queue_nonce": "7", "queued_at": "1765188000",
                       "tx_hash": hash, "to": SAFE, "value": "2000000000000000000",
                       "operation": 0}),
                FlagFacts::VaultTxQueued {
                    delay_module: Address::from_str(DELAY).unwrap(),
                    queue_nonce: U256::from(7),
                    queued_at: 1_765_188_000,
                    tx_hash: B256::from_str(&hash).unwrap(),
                    to: Address::from_str(SAFE).unwrap(),
                    value: U256::from(2_000_000_000_000_000_000_u64),
                    operation: 0,
                },
            ),
            (
                "vault_config_change",
                json!({"delay_module": DELAY, "change": "delay_nonce_set", "value": "6"}),
                FlagFacts::VaultConfigChange {
                    delay_module: Address::from_str(DELAY).unwrap(),
                    change: VaultChange::DelayNonceSet,
                    value: Some("6".into()),
                },
            ),
            (
                "vault_no_expiry",
                json!({"delay_module": DELAY}),
                FlagFacts::VaultNoExpiry {
                    delay_module: Address::from_str(DELAY).unwrap(),
                },
            ),
        ];
        for (kind, facts, expected) in cases {
            assert_eq!(
                only(vec![flag(kind, facts)]).unwrap().facts,
                expected,
                "{kind}"
            );
        }
    }

    #[test]
    fn facts_that_do_not_fit_the_kind_are_dropped_and_the_flag_stays() {
        let wrong = [
            ("hacked_list", json!({"reference": "Has Spaces"})),
            ("hacked_list", json!({"reference": "a".repeat(65)})),
            (
                "transfer_burst",
                json!({"victims": 3.5, "window_seconds": 1, "recipients": 1}),
            ),
            (
                "transfer_burst",
                json!({"victims": "3", "window_seconds": 1, "recipients": 1}),
            ),
            (
                "transfer_burst",
                json!({"victims": -1, "window_seconds": 1, "recipients": 1}),
            ),
            ("ownership_change", json!({"previous_owner": SAFE})),
            ("vault_tx_queued", json!({"delay_module": DELAY})),
            (
                "vault_config_change",
                json!({"delay_module": DELAY, "change": 3}),
            ),
            ("vault_no_expiry", json!("text")),
        ];
        for (kind, facts) in wrong {
            let flag = only(vec![flag(kind, facts)]).unwrap();
            assert_eq!(flag.facts, FlagFacts::Unspecified, "{kind}");
        }
    }

    #[test]
    fn a_queued_item_needs_a_whole_hash_and_a_call_or_delegate_call() {
        let good = json!({"delay_module": DELAY, "queue_nonce": "7", "queued_at": "1",
                          "tx_hash": "ab".repeat(32), "to": SAFE, "value": "0", "operation": 1});
        assert_ne!(
            only(vec![flag("vault_tx_queued", good.clone())])
                .unwrap()
                .facts,
            FlagFacts::Unspecified
        );
        for (key, bad) in [
            ("tx_hash", json!("ab".repeat(31))),
            ("tx_hash", json!("zz".repeat(32))),
            ("operation", json!(2)),
            ("queue_nonce", json!("07")),
            ("value", json!("-1")),
            ("value", json!("1".repeat(79))),
        ] {
            let mut facts = good.clone();
            facts[key] = bad;
            assert_eq!(
                only(vec![flag("vault_tx_queued", facts)]).unwrap().facts,
                FlagFacts::Unspecified,
                "{key}"
            );
        }
    }

    #[test]
    fn an_unknown_kind_keeps_the_flag_and_an_unknown_severity_reads_as_red() {
        let mut odd = flag("brand_new_kind", json!({"anything": 1}));
        odd["severity"] = json!("purple");
        let parsed = only(vec![odd]).unwrap();
        assert_eq!(parsed.kind, FlagKind::Unknown);
        assert_eq!(parsed.severity, FlagSeverity::Red);
        assert_eq!(parsed.facts, FlagFacts::Unspecified);
    }

    #[test]
    fn an_unknown_vault_change_is_kept_as_unknown() {
        let facts = json!({"delay_module": DELAY, "change": "safe_something_new", "value": null});
        let parsed = only(vec![flag("vault_config_change", facts)]).unwrap();
        assert_eq!(
            parsed.facts,
            FlagFacts::VaultConfigChange {
                delay_module: Address::from_str(DELAY).unwrap(),
                change: VaultChange::Unknown,
                value: None,
            }
        );
    }

    #[test]
    fn a_missing_facts_object_leaves_the_flag_without_facts() {
        let mut bare = flag("proxy_upgrade", Value::Null);
        bare.as_object_mut().unwrap().remove("facts");
        assert_eq!(only(vec![bare]).unwrap().facts, FlagFacts::Unspecified);
    }

    #[test]
    fn identity_fields_are_strict() {
        let tamper = |key: &str, value: Value| {
            let mut bad = flag("hacked_list", json!({"reference": "x"}));
            bad[key] = value;
            only(vec![bad])
        };
        for (key, value) in [
            ("id", json!(1)),
            ("id", json!("01")),
            ("id", json!("-1")),
            ("id", json!("1".repeat(21))),
            ("chain_id", json!("84532 ")),
            ("chain_id", json!("0x1")),
            ("address", json!("0x1234")),
            ("address", json!(SAFE.to_lowercase().replace("0x", ""))),
            ("address", json!(SAFE.replace("E7", "e7"))),
            ("block_number", json!("1.5")),
            ("published_at", json!("2026-12-08 10:00:00")),
            ("published_at", json!("2026-13-08T10:00:00Z")),
            ("severity", json!(1)),
            ("kind", json!(null)),
        ] {
            assert_eq!(
                tamper(key, value.clone()),
                Err(FlagsError::Malformed),
                "{key} {value}"
            );
        }
    }

    #[test]
    fn a_lowercase_address_is_accepted_and_compares_equal() {
        let mut lower = flag("hacked_list", json!({"reference": "x"}));
        lower["address"] = json!(SAFE.to_lowercase());
        assert_eq!(
            only(vec![lower]).unwrap().address,
            Address::from_str(SAFE).unwrap()
        );
    }

    #[test]
    fn ids_must_increase_within_a_page() {
        let mut second = flag("hacked_list", json!({"reference": "x"}));
        second["id"] = json!("1");
        assert_eq!(
            parse_flags_body(&page(vec![
                flag("hacked_list", json!({"reference": "x"})),
                second
            ])),
            Err(FlagsError::Malformed)
        );
    }

    #[test]
    fn a_page_holds_at_most_500_flags() {
        let many = |count: usize| {
            (1..=count)
                .map(|id| {
                    let mut item = flag("hacked_list", json!({"reference": "x"}));
                    item["id"] = json!(id.to_string());
                    item
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(parse_flags_body(&page(many(500))).unwrap().flags.len(), 500);
        assert_eq!(
            parse_flags_body(&page(many(501))),
            Err(FlagsError::Malformed)
        );
    }

    #[test]
    fn heads_are_bounded_and_strict() {
        let with_heads = |heads: Value| {
            json!({"flags": [], "next": "0", "has_more": false, "watcher_head": heads})
                .to_string()
                .into_bytes()
        };
        let many: Vec<Value> = (0..65)
            .map(|chain| json!({"chain_id": chain.to_string(), "block_number": "1"}))
            .collect();
        assert_eq!(
            parse_flags_body(&with_heads(json!(many))),
            Err(FlagsError::Malformed)
        );
        assert_eq!(
            parse_flags_body(&with_heads(json!([{"chain_id": 1, "block_number": "1"}]))),
            Err(FlagsError::Malformed)
        );
        assert_eq!(
            parse_flags_body(&with_heads(json!("x"))),
            Err(FlagsError::Malformed)
        );
    }

    #[test]
    fn the_envelope_fields_are_required_and_typed() {
        for body in [
            r#"{"next":"0","has_more":false}"#,
            r#"{"flags":[],"has_more":false}"#,
            r#"{"flags":[],"next":"0"}"#,
            r#"{"flags":[],"next":0,"has_more":false}"#,
            r#"{"flags":[],"next":"-1","has_more":false}"#,
            r#"{"flags":[],"next":"0","has_more":"no"}"#,
            r#"{"flags":{},"next":"0","has_more":false}"#,
            r"[]",
            r"null",
            "",
        ] {
            assert_eq!(
                parse_flags_body(body.as_bytes()),
                Err(FlagsError::Malformed),
                "{body}"
            );
        }
        assert!(parse_flags_body(br#"{"flags":[],"next":"0","has_more":true}"#).is_ok());
    }

    #[test]
    fn duplicate_keys_and_trailing_data_are_refused() {
        for body in [
            r#"{"flags":[],"flags":[],"next":"0","has_more":false}"#,
            r#"{"flags":[],"next":"0","has_more":false} {}"#,
            r#"{"flags":[],"next":"0","has_more":false,}"#,
        ] {
            assert_eq!(
                parse_flags_body(body.as_bytes()),
                Err(FlagsError::Malformed),
                "{body}"
            );
        }
    }

    #[test]
    fn duplicate_keys_inside_facts_are_refused() {
        let text = format!(
            r#"{{"flags":[{{"id":"1","chain_id":"1","address":"{SAFE}","kind":"hacked_list","severity":"red","block_number":"1","published_at":"2026-12-08T10:00:00Z","facts":{{"reference":"a","reference":"b"}}}}],"next":"1","has_more":false}}"#
        );
        assert_eq!(
            parse_flags_body(text.as_bytes()),
            Err(FlagsError::Malformed)
        );
    }

    #[test]
    fn unknown_fields_are_ignored_so_the_feed_can_grow() {
        let mut extended = flag("hacked_list", json!({"reference": "x", "extra": 1}));
        extended["note"] = json!("ignored");
        let body = json!({"flags": [extended], "next": "1", "has_more": false, "later": true});
        assert!(parse_flags_body(body.to_string().as_bytes()).is_ok());
    }

    #[test]
    fn a_body_over_the_cap_is_refused_without_parsing() {
        assert_eq!(
            parse_flags_body(&vec![b' '; MAX_BODY_LEN + 1]),
            Err(FlagsError::Malformed)
        );
    }

    #[test]
    fn nesting_beyond_the_limit_is_refused() {
        let deep = format!(
            r#"{{"flags":[],"next":"0","has_more":false,"x":{}{}}}"#,
            "[".repeat(40),
            "]".repeat(40)
        );
        assert_eq!(
            parse_flags_body(deep.as_bytes()),
            Err(FlagsError::Malformed)
        );
    }
}
