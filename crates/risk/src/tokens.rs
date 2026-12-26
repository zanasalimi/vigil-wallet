//! The token list: tokens Vigil recognises by chain and address, read from a committed file.
//!
//! A token that is not here is unknown, never suspicious on its own. Entries are reviewed by
//! hand, so a symbol shown to the user never comes from a contract.

use std::collections::BTreeMap;
use std::str::FromStr;

use alloy_primitives::Address;
use serde::Deserialize;

use crate::facts::TokenMeta;

const EMBEDDED: &str = include_str!("../data/token-lists.json");
const MAX_SYMBOL_LEN: usize = 12;
const MAX_DECIMALS: u8 = 36;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
#[error("the token list is not valid")]
pub struct ListError;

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

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TokenLists {
    entries: BTreeMap<(u64, Address), TokenMeta>,
}

impl TokenLists {
    /// # Errors
    ///
    /// The file is malformed, has an invalid address, symbol or decimals, or lists a token
    /// twice.
    pub fn from_json(json: &str) -> Result<Self, ListError> {
        let file: File = serde_json::from_str(json).map_err(|_| ListError)?;
        let mut entries = BTreeMap::new();
        for entry in file.tokens {
            let address = Address::from_str(&entry.address).map_err(|_| ListError)?;
            let symbol_ok = (1..=MAX_SYMBOL_LEN).contains(&entry.symbol.len())
                && entry.symbol.bytes().all(|b| b.is_ascii_alphanumeric());
            if entry.chain_id == 0 || !symbol_ok || entry.decimals > MAX_DECIMALS {
                return Err(ListError);
            }
            let meta = TokenMeta {
                symbol: entry.symbol,
                decimals: entry.decimals,
            };
            if entries.insert((entry.chain_id, address), meta).is_some() {
                return Err(ListError);
            }
        }
        Ok(Self { entries })
    }

    /// # Errors
    ///
    /// Never for the committed file, which a test checks.
    pub fn embedded() -> Result<Self, ListError> {
        Self::from_json(EMBEDDED)
    }

    #[must_use]
    pub fn get(&self, chain_id: u64, address: Address) -> Option<&TokenMeta> {
        self.entries.get(&(chain_id, address))
    }
}

#[cfg(test)]
mod tests {
    use alloy_primitives::address;

    use super::*;

    const USDC: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");

    fn one(chain_id: u64, symbol: &str, decimals: u8) -> String {
        format!(
            r#"{{"tokens":[{{"chain_id":{chain_id},"address":"{USDC}","symbol":"{symbol}","decimals":{decimals}}}]}}"#
        )
    }

    #[test]
    fn the_committed_list_loads_and_knows_usdc_on_mainnet_only() {
        let lists = TokenLists::embedded().unwrap();
        let usdc = lists.get(1, USDC).unwrap();
        assert_eq!((usdc.symbol.as_str(), usdc.decimals), ("USDC", 6));
        assert!(lists.get(8_453, USDC).is_none());
        assert!(
            lists
                .get(1, address!("0000000000000000000000000000000000000001"))
                .is_none()
        );
    }

    #[test]
    fn a_list_with_a_bad_entry_is_refused_whole() {
        assert!(TokenLists::from_json(&one(1, "USDC", 6)).is_ok());
        assert!(TokenLists::from_json(&one(1, "USDC", 36)).is_ok());
        for bad in [
            one(0, "USDC", 6),
            one(1, "", 6),
            one(1, "US DC", 6),
            one(1, "ABCDEFGHIJKLM", 6),
            one(1, "USDC", 37),
            r#"{"tokens":[{"chain_id":1,"address":"0x12","symbol":"A","decimals":1}]}"#.to_owned(),
            r#"{"tokens":[],"extra":1}"#.to_owned(),
        ] {
            assert_eq!(TokenLists::from_json(&bad), Err(ListError), "{bad}");
        }
        let twice = format!(
            r#"{{"tokens":[{e},{e}]}}"#,
            e = format!(r#"{{"chain_id":1,"address":"{USDC}","symbol":"A","decimals":1}}"#)
        );
        assert_eq!(TokenLists::from_json(&twice), Err(ListError));
    }
}
