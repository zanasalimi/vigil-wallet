//! The tokens the server prices: a committed list per supported mainnet, read at startup.

use std::collections::HashSet;

use alloy_primitives::Address;
use serde::Deserialize;

use super::MAX_PRICES;
use crate::chain::SUPPORTED_CHAINS;

const EMBEDDED: &str = include_str!("tokens.json");

#[derive(Debug, thiserror::Error)]
#[error("the token list is not valid")]
pub struct ListError;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChainTokens {
    pub chain_id: u64,
    /// The price source's id of the chain's native coin.
    pub native: String,
    /// The price source's id of the chain's token platform.
    pub platform: String,
    pub tokens: Vec<Address>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TokenList {
    chains: Vec<ChainTokens>,
}

impl TokenList {
    /// # Errors
    ///
    /// The list is malformed, names a chain outside the supported mainnets, repeats a chain
    /// or a token, or is larger than one answer may be.
    pub fn from_json(json: &str) -> Result<Self, ListError> {
        let list: Self = serde_json::from_str(json).map_err(|_| ListError)?;
        let mut chains = HashSet::new();
        let mut total = 0_usize;
        for chain in &list.chains {
            let mainnet = SUPPORTED_CHAINS
                .iter()
                .skip(5)
                .any(|id| *id == chain.chain_id);
            let tokens: HashSet<_> = chain.tokens.iter().collect();
            let valid_id = |id: &str| {
                !id.is_empty()
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            };
            if !mainnet
                || !chains.insert(chain.chain_id)
                || tokens.len() != chain.tokens.len()
                || !valid_id(&chain.native)
                || !valid_id(&chain.platform)
            {
                return Err(ListError);
            }
            total += chain.tokens.len() + 1;
        }
        if total > MAX_PRICES {
            return Err(ListError);
        }
        Ok(list)
    }

    /// # Errors
    ///
    /// Never for the committed list, which a test checks.
    pub fn embedded() -> Result<Self, ListError> {
        Self::from_json(EMBEDDED)
    }

    #[must_use]
    pub fn chains(&self) -> &[ChainTokens] {
        &self.chains
    }

    /// Whether the chain's native coin (`None`) or the token is priced.
    #[must_use]
    pub fn contains(&self, chain_id: u64, token: Option<Address>) -> bool {
        self.chains
            .iter()
            .find(|chain| chain.chain_id == chain_id)
            .is_some_and(|chain| token.is_none_or(|token| chain.tokens.contains(&token)))
    }
}

#[cfg(test)]
mod tests {
    use alloy_primitives::address;

    use super::*;

    #[test]
    fn the_committed_list_is_valid_and_covers_every_mainnet() {
        let list = TokenList::embedded().unwrap();
        let chains: Vec<u64> = list.chains().iter().map(|chain| chain.chain_id).collect();
        assert_eq!(chains, [1, 8_453, 42_161, 10, 137]);
        assert!(list.contains(1, None));
        assert!(list.contains(
            1,
            Some(address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"))
        ));
        assert!(!list.contains(
            1,
            Some(address!("0000000000000000000000000000000000000001"))
        ));
        assert!(!list.contains(56, None));
    }

    #[test]
    fn lists_with_testnets_duplicates_or_odd_ids_are_refused() {
        let token = "0x0000000000000000000000000000000000000001";
        let chain = |id: u64, native: &str, tokens: &str| {
            format!(
                r#"{{"chains":[{{"chain_id":{id},"native":"{native}","platform":"p","tokens":[{tokens}]}}]}}"#
            )
        };
        assert!(TokenList::from_json(&chain(1, "ethereum", &format!(r#""{token}""#))).is_ok());
        assert!(TokenList::from_json(&chain(11_155_111, "ethereum", "")).is_err());
        assert!(
            TokenList::from_json(&chain(1, "ethereum", &format!(r#""{token}","{token}""#)))
                .is_err()
        );
        assert!(TokenList::from_json(&chain(1, "Ethereum", "")).is_err());
        assert!(TokenList::from_json(&chain(1, "a/b", "")).is_err());
        assert!(TokenList::from_json(r#"{"chains":[],"extra":1}"#).is_err());
    }
}
