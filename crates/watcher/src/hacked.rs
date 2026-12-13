//! The reviewed list of known-hacked contracts.
//!
//! The list file is the trust boundary, so parsing is strict: unknown fields, duplicate
//! entries, malformed addresses and oversized files are all rejected as a whole.

use std::collections::HashSet;
use std::path::Path;

use alloy_primitives::Address;
use serde::Deserialize;

use crate::error::ListError;
use crate::facts::{FlagFacts, HackedListFacts};
use crate::types::{ChainId, NewFlag};

pub const MAX_LIST_BYTES: usize = 8 << 20;
pub const MAX_ENTRIES: usize = 10_000;
const MAX_REASON_CHARS: usize = 280;
const MAX_ID_CHARS: usize = 64;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawList {
    version: u64,
    entries: Vec<RawEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawEntry {
    id: String,
    chain_id: String,
    address: String,
    reason: String,
    reference: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HackedEntry {
    /// What the feed calls the entry; the reason and reference stay with the reviewers.
    pub id: String,
    pub chain_id: ChainId,
    pub address: Address,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HackedList {
    entries: Vec<HackedEntry>,
}

impl HackedList {
    pub fn parse(bytes: &[u8]) -> Result<Self, ListError> {
        if bytes.len() > MAX_LIST_BYTES {
            return Err(ListError::TooLarge(MAX_LIST_BYTES));
        }
        let raw: RawList = serde_json::from_slice(bytes).map_err(|_| ListError::Malformed)?;
        if raw.version != 1 {
            return Err(ListError::UnsupportedVersion(raw.version));
        }
        if raw.entries.len() > MAX_ENTRIES {
            return Err(ListError::TooManyEntries(MAX_ENTRIES));
        }

        let mut seen = HashSet::new();
        let mut ids = HashSet::new();
        let mut entries = Vec::with_capacity(raw.entries.len());
        for (index, entry) in raw.entries.iter().enumerate() {
            let chain_id = parse_chain_id(&entry.chain_id).ok_or(ListError::InvalidEntry {
                index,
                field: "chain_id",
            })?;
            let address = parse_address(&entry.address).ok_or(ListError::InvalidEntry {
                index,
                field: "address",
            })?;
            if !valid_id(&entry.id) {
                return Err(ListError::InvalidEntry { index, field: "id" });
            }
            if !ids.insert(entry.id.as_str()) {
                return Err(ListError::Duplicate(index));
            }
            if entry.reason.trim().is_empty() || entry.reason.chars().count() > MAX_REASON_CHARS {
                return Err(ListError::InvalidEntry {
                    index,
                    field: "reason",
                });
            }
            if !entry.reference.starts_with("https://") || entry.reference.len() > 512 {
                return Err(ListError::InvalidEntry {
                    index,
                    field: "reference",
                });
            }
            if !seen.insert((chain_id, address)) {
                return Err(ListError::Duplicate(index));
            }
            entries.push(HackedEntry {
                id: entry.id.clone(),
                chain_id,
                address,
            });
        }
        Ok(Self { entries })
    }

    pub fn load(path: &Path) -> Result<Self, ListError> {
        // Read one byte past the limit so an oversized file is rejected without loading it all.
        use std::io::Read;
        let file = std::fs::File::open(path).map_err(|_| ListError::Unreadable)?;
        let mut bytes = Vec::new();
        file.take(MAX_LIST_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| ListError::Unreadable)?;
        Self::parse(&bytes)
    }

    pub fn entries(&self) -> &[HackedEntry] {
        &self.entries
    }

    /// One flag per entry; the store's deduplication makes repeated syncs harmless.
    pub fn flags(&self, block_for: impl Fn(ChainId) -> u64) -> Vec<NewFlag> {
        self.entries
            .iter()
            .map(|e| {
                NewFlag::new(
                    e.chain_id,
                    e.address,
                    block_for(e.chain_id),
                    None,
                    None,
                    FlagFacts::HackedList(HackedListFacts {
                        reference: e.id.clone(),
                    }),
                )
            })
            .collect()
    }
}

/// Entry ids reach the app, so they are limited to what can never be mistaken for text to show.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_CHARS
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn parse_chain_id(s: &str) -> Option<ChainId> {
    let canonical =
        !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) && (s == "0" || !s.starts_with('0'));
    if !canonical {
        return None;
    }
    s.parse().ok().filter(|id| *id != 0)
}

fn parse_address(s: &str) -> Option<Address> {
    let hex = s.strip_prefix("0x")?;
    if hex.len() != 40 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    s.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::FlagKind;

    fn entry(chain: &str, address: &str) -> String {
        let id = format!(
            "{chain}-{}",
            address.get(2..8).unwrap_or("short").to_lowercase()
        );
        format!(
            r#"{{"id":"{id}","chain_id":"{chain}","address":"{address}","reason":"drained approvals","reference":"https://example.org/incident"}}"#
        )
    }

    fn list(entries: &[String]) -> Vec<u8> {
        format!(r#"{{"version":1,"entries":[{}]}}"#, entries.join(",")).into_bytes()
    }

    const A: &str = "0x52908400098527886E0F7030069857D2E4169EE7";
    const B: &str = "0x8617E340B3D01FA5F11F306F4090FD50E238070D";

    #[test]
    fn valid_list_becomes_red_flags() {
        let parsed = HackedList::parse(&list(&[entry("1", A), entry("8453", B)])).unwrap();
        let flags = parsed.flags(|chain| chain * 2);
        assert_eq!(flags.len(), 2);
        assert!(
            flags
                .iter()
                .all(|f| f.kind == FlagKind::HackedList && f.tx_hash.is_none())
        );
        assert_eq!(flags[1].chain_id, 8453);
        assert_eq!(flags[1].block_number, 16_906);
    }

    #[test]
    fn empty_list_is_valid() {
        assert!(HackedList::parse(&list(&[])).unwrap().entries().is_empty());
    }

    #[test]
    fn rejects_unknown_fields_and_versions() {
        let extra = br#"{"version":1,"entries":[],"note":"x"}"#;
        assert_eq!(HackedList::parse(extra), Err(ListError::Malformed));
        let v2 = br#"{"version":2,"entries":[]}"#;
        assert_eq!(HackedList::parse(v2), Err(ListError::UnsupportedVersion(2)));
        let entry_extra = format!(
            r#"{{"version":1,"entries":[{{"chain_id":"1","address":"{A}","reason":"r","reference":"https://e.org","extra":1}}]}}"#
        );
        assert_eq!(
            HackedList::parse(entry_extra.as_bytes()),
            Err(ListError::Malformed)
        );
    }

    #[test]
    fn rejects_bad_entries() {
        let bad = |e: String| HackedList::parse(&list(&[e]));
        assert_eq!(
            bad(entry("01", A)),
            Err(ListError::InvalidEntry {
                index: 0,
                field: "chain_id"
            })
        );
        assert_eq!(
            bad(entry("0", A)),
            Err(ListError::InvalidEntry {
                index: 0,
                field: "chain_id"
            })
        );
        assert_eq!(
            bad(entry("1", "0x1234")),
            Err(ListError::InvalidEntry {
                index: 0,
                field: "address"
            })
        );
        assert_eq!(
            bad(entry("1", &A[2..])),
            Err(ListError::InvalidEntry {
                index: 0,
                field: "address"
            })
        );
        let no_reason = entry("1", A).replace("drained approvals", "  ");
        assert_eq!(
            bad(no_reason),
            Err(ListError::InvalidEntry {
                index: 0,
                field: "reason"
            })
        );
        let http = entry("1", A).replace("https://", "http://");
        assert_eq!(
            bad(http),
            Err(ListError::InvalidEntry {
                index: 0,
                field: "reference"
            })
        );
    }

    #[test]
    fn ids_are_short_lowercase_slugs_and_unique() {
        let with_id = |id: &str| entry("1", A).replace("1-529084", id);
        for bad in ["", "Upper", "has space", "under_score", &"a".repeat(65)] {
            assert_eq!(
                HackedList::parse(&list(&[with_id(bad)])),
                Err(ListError::InvalidEntry {
                    index: 0,
                    field: "id"
                }),
                "{bad}"
            );
        }
        assert!(HackedList::parse(&list(&[with_id(&"a".repeat(64))])).is_ok());
        let first = entry("1", A);
        let same_id = entry("8453", B).replace("8453-8617e3", "1-529084");
        assert_eq!(
            HackedList::parse(&list(&[first, same_id])),
            Err(ListError::Duplicate(1))
        );
    }

    #[test]
    fn the_flag_names_only_the_entry_id() {
        let parsed = HackedList::parse(&list(&[entry("1", A)])).unwrap();
        let flags = parsed.flags(|_| 5);
        assert_eq!(
            flags[0].facts,
            FlagFacts::HackedList(HackedListFacts {
                reference: "1-529084".to_owned()
            })
        );
    }
    #[test]
    fn rejects_duplicates_case_insensitively() {
        let lower = A.to_lowercase();
        let result = HackedList::parse(&list(&[entry("1", A), entry("1", &lower)]));
        assert_eq!(result, Err(ListError::Duplicate(1)));
        assert!(HackedList::parse(&list(&[entry("1", A), entry("10", A)])).is_ok());
    }

    #[test]
    fn rejects_oversized_input() {
        let big = vec![b' '; MAX_LIST_BYTES + 1];
        assert_eq!(
            HackedList::parse(&big),
            Err(ListError::TooLarge(MAX_LIST_BYTES))
        );
    }

    #[test]
    fn rejects_too_many_entries() {
        let one = format!(
            r#"{{"id":"a","chain_id":"1","address":"{A}","reason":"r","reference":"https://a.b"}}"#
        );
        let many = vec![one; MAX_ENTRIES + 1];
        assert_eq!(
            HackedList::parse(&list(&many)),
            Err(ListError::TooManyEntries(MAX_ENTRIES))
        );
    }

    #[test]
    fn missing_file_is_unreadable() {
        let missing = Path::new("definitely/not/here.json");
        assert_eq!(HackedList::load(missing), Err(ListError::Unreadable));
    }
}
