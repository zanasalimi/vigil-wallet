//! The token list compiled into the core. Whether a token is known, and what its symbol and
//! decimals are, comes from here and never from the app, so a compromised JavaScript layer
//! cannot vouch for a token it made up. The file is shared with the risk engine.

use std::collections::BTreeMap;
use std::str::FromStr;
use std::sync::OnceLock;

use alloy_primitives::Address;
use serde::Deserialize;

const EMBEDDED: &str = include_str!("../../risk/data/token-lists.json");
const MAX_SYMBOL_LEN: usize = 12;
const MAX_DECIMALS: u8 = 36;

/// A token on the list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listed {
    pub symbol: String,
    pub decimals: u8,
}

type Entries = BTreeMap<(u64, Address), Listed>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    tokens: Vec<Entry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    chain_id: u64,
    address: String,
    symbol: String,
    decimals: u8,
}

/// `None` when the file is malformed, has an invalid entry or lists a token twice: a list
/// that cannot be trusted whole is not used at all.
fn parse(json: &str) -> Option<Entries> {
    let file: File = serde_json::from_str(json).ok()?;
    let mut entries = Entries::new();
    for entry in file.tokens {
        let address = Address::from_str(&entry.address).ok()?;
        let symbol_ok = (1..=MAX_SYMBOL_LEN).contains(&entry.symbol.len())
            && entry.symbol.bytes().all(|b| b.is_ascii_alphanumeric());
        if entry.chain_id == 0 || !symbol_ok || entry.decimals > MAX_DECIMALS {
            return None;
        }
        let listed = Listed {
            symbol: entry.symbol,
            decimals: entry.decimals,
        };
        if entries.insert((entry.chain_id, address), listed).is_some() {
            return None;
        }
    }
    Some(entries)
}

/// The token on `chain_id` at `token`, if the compiled list has it.
pub fn lookup(chain_id: u64, token: Address) -> Option<&'static Listed> {
    static LIST: OnceLock<Entries> = OnceLock::new();
    LIST.get_or_init(|| parse(EMBEDDED).unwrap_or_default())
        .get(&(chain_id, token))
}

#[cfg(test)]
mod tests {
    use alloy_primitives::address;

    use super::*;

    const USDC: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");

    #[test]
    fn the_compiled_list_loads_and_is_per_chain() {
        assert!(parse(EMBEDDED).is_some());
        let usdc = lookup(1, USDC).unwrap();
        assert_eq!((usdc.symbol.as_str(), usdc.decimals), ("USDC", 6));
        assert!(lookup(8_453, USDC).is_none());
        assert!(lookup(1, address!("0000000000000000000000000000000000000001")).is_none());
    }

    #[test]
    fn a_list_with_one_bad_entry_is_refused_whole() {
        let one = |chain_id: u64, symbol: &str, decimals: u8| {
            format!(
                r#"{{"tokens":[{{"chain_id":{chain_id},"address":"{USDC}","symbol":"{symbol}","decimals":{decimals}}}]}}"#
            )
        };
        assert!(parse(&one(1, "USDC", 6)).is_some());
        for bad in [
            one(0, "USDC", 6),
            one(1, "", 6),
            one(1, "US DC", 6),
            one(1, "ABCDEFGHIJKLM", 6),
            one(1, "USDC", 37),
            r#"{"tokens":[],"extra":1}"#.to_owned(),
        ] {
            assert!(parse(&bad).is_none(), "{bad}");
        }
        let twice = format!(
            r#"{{"tokens":[{{"chain_id":1,"address":"{USDC}","symbol":"A","decimals":1}},{{"chain_id":1,"address":"{USDC}","symbol":"B","decimals":1}}]}}"#
        );
        assert!(parse(&twice).is_none());
    }
}
