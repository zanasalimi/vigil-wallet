//! The price source over CoinGecko's HTTP API.
//!
//! Numbers arrive as JSON text and are converted to integers without a float in between. Every
//! call has a timeout and a bounded retry, redirects are not followed, and the response size
//! is capped.

use std::collections::HashMap;
use std::fmt;
use std::time::Duration;

use alloy_primitives::{Address, U256};
use alloy_transport_http::reqwest::{Client, StatusCode, redirect};
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use serde_json::value::RawValue;
use vigil_watcher::error::SourceError;
use vigil_watcher::provider::{RetryPolicy, with_retry};

use super::decimal::{price_24h_ago, usd_e18};
use super::{HistoryPoint, PriceEntry, PriceError, PriceSource, Range, TokenList};
use crate::chain::BoxFuture;

const DEFAULT_BASE: &str = "https://api.coingecko.com/api/v3";
const KEY_HEADER: &str = "x-cg-demo-api-key";
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
/// CoinGecko's URL length limit allows far more, but small batches keep one bad address from
/// costing the whole refresh.
const ADDRESSES_PER_REQUEST: usize = 50;

pub struct CoinGecko {
    http: Client,
    base: String,
    key: Option<SecretString>,
    list: TokenList,
    policy: RetryPolicy,
}

// The key is a secret.
impl fmt::Debug for CoinGecko {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CoinGecko").finish_non_exhaustive()
    }
}

#[derive(Debug, thiserror::Error)]
#[error("the price client could not be built")]
pub struct ClientError;

impl CoinGecko {
    /// # Errors
    ///
    /// The HTTP client could not be built.
    pub fn new(key: Option<SecretString>, list: TokenList) -> Result<Self, ClientError> {
        Self::with_base(
            DEFAULT_BASE.to_owned(),
            key,
            list,
            RetryPolicy {
                attempts: 3,
                base_delay: Duration::from_millis(500),
                call_timeout: Duration::from_secs(15),
            },
        )
    }

    /// Points the client elsewhere, which tests use to reach a local stand-in.
    ///
    /// # Errors
    ///
    /// The HTTP client could not be built.
    pub fn with_base(
        base: String,
        key: Option<SecretString>,
        list: TokenList,
        policy: RetryPolicy,
    ) -> Result<Self, ClientError> {
        let http = Client::builder()
            .redirect(redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(policy.call_timeout)
            .build()
            .map_err(|_| ClientError)?;
        Ok(Self {
            http,
            base,
            key,
            list,
            policy,
        })
    }

    async fn get(&self, path_and_query: &str) -> Result<Vec<u8>, SourceError> {
        with_retry(self.policy, || async {
            let mut request = self.http.get(format!("{}{path_and_query}", self.base));
            if let Some(key) = &self.key {
                request = request.header(KEY_HEADER, key.expose_secret());
            }
            let mut response = request.send().await.map_err(|_| SourceError::Transport)?;
            match response.status() {
                status if status.is_success() => {}
                StatusCode::TOO_MANY_REQUESTS => return Err(SourceError::Transport),
                status if status.is_server_error() => return Err(SourceError::Transport),
                _ => return Err(SourceError::Rejected),
            }
            let mut body = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| SourceError::Transport)? {
                if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
                    return Err(SourceError::Malformed);
                }
                body.extend_from_slice(&chunk);
            }
            Ok(body)
        })
        .await
    }
}

fn convert(error: SourceError) -> PriceError {
    match error {
        SourceError::Malformed => PriceError::Malformed,
        _ => PriceError::Unavailable,
    }
}

type Quotes = HashMap<String, HashMap<String, Box<RawValue>>>;

fn text(value: &RawValue) -> &str {
    value.get()
}

/// Price and change from one quote object, `None` when the price is missing or malformed.
fn quote(fields: &HashMap<String, Box<RawValue>>) -> Option<(U256, Option<U256>)> {
    let price = usd_e18(text(fields.get("usd")?))?;
    let before = fields
        .get("usd_24h_change")
        .and_then(|change| price_24h_ago(price, text(change)));
    Some((price, before))
}

fn parse_quotes(body: &[u8]) -> Result<Quotes, PriceError> {
    serde_json::from_slice(body).map_err(|_| PriceError::Malformed)
}

impl PriceSource for CoinGecko {
    fn current(&self) -> BoxFuture<'_, Result<Vec<PriceEntry>, PriceError>> {
        Box::pin(async move {
            let mut entries = Vec::new();

            let natives: Vec<&str> = {
                let mut ids: Vec<&str> = self
                    .list
                    .chains()
                    .iter()
                    .map(|c| c.native.as_str())
                    .collect();
                ids.sort_unstable();
                ids.dedup();
                ids
            };
            let body = self
                .get(&format!(
                    "/simple/price?ids={}&vs_currencies=usd&include_24hr_change=true",
                    natives.join(",")
                ))
                .await
                .map_err(convert)?;
            let quotes = parse_quotes(&body)?;
            for chain in self.list.chains() {
                // A coin the source did not price is left out, not guessed.
                if let Some((usd_e18, usd_24h_ago_e18)) = quotes.get(&chain.native).and_then(quote)
                {
                    entries.push(PriceEntry {
                        chain_id: chain.chain_id,
                        token: None,
                        usd_e18,
                        usd_24h_ago_e18,
                    });
                }
            }

            for chain in self.list.chains() {
                for batch in chain.tokens.chunks(ADDRESSES_PER_REQUEST) {
                    let addresses: Vec<String> =
                        batch.iter().map(|token| format!("{token:#x}")).collect();
                    let body = self
                        .get(&format!(
                            "/simple/token_price/{}?contract_addresses={}&vs_currencies=usd&include_24hr_change=true",
                            chain.platform,
                            addresses.join(",")
                        ))
                        .await
                        .map_err(convert)?;
                    let quotes = parse_quotes(&body)?;
                    for token in batch {
                        let key = format!("{token:#x}");
                        if let Some((usd_e18, usd_24h_ago_e18)) = quotes.get(&key).and_then(quote) {
                            entries.push(PriceEntry {
                                chain_id: chain.chain_id,
                                token: Some(*token),
                                usd_e18,
                                usd_24h_ago_e18,
                            });
                        }
                    }
                }
            }
            Ok(entries)
        })
    }

    fn history(
        &self,
        chain_id: u64,
        token: Option<Address>,
        range: Range,
    ) -> BoxFuture<'_, Result<Vec<HistoryPoint>, PriceError>> {
        Box::pin(async move {
            let chain = self
                .list
                .chains()
                .iter()
                .find(|chain| chain.chain_id == chain_id)
                .ok_or(PriceError::Unavailable)?;
            let days = match range {
                Range::Hour | Range::Day => 1,
                Range::Week => 7,
                Range::Month => 30,
                Range::Year => 365,
            };
            let path = match token {
                None => format!(
                    "/coins/{}/market_chart?vs_currency=usd&days={days}",
                    chain.native
                ),
                Some(token) => format!(
                    "/coins/{}/contract/{token:#x}/market_chart?vs_currency=usd&days={days}",
                    chain.platform
                ),
            };
            parse_history(&self.get(&path).await.map_err(convert)?)
        })
    }
}

#[derive(Deserialize)]
struct MarketChart {
    prices: Vec<[Box<RawValue>; 2]>,
}

fn parse_history(body: &[u8]) -> Result<Vec<HistoryPoint>, PriceError> {
    let chart: MarketChart = serde_json::from_slice(body).map_err(|_| PriceError::Malformed)?;
    chart
        .prices
        .iter()
        .map(|[millis, price]| {
            // Milliseconds are an integer; the source may write one as `1765188000000.0`.
            let (false, millis) =
                super::decimal::parse_scaled(text(millis), 0).ok_or(PriceError::Malformed)?
            else {
                return Err(PriceError::Malformed);
            };
            let at =
                u64::try_from(millis / U256::from(1_000)).map_err(|_| PriceError::Malformed)?;
            let usd_e18 = usd_e18(text(price)).ok_or(PriceError::Malformed)?;
            Ok(HistoryPoint { at, usd_e18 })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_are_converted_without_floats() {
        let body = br#"{"ethereum":{"usd":3686.1,"usd_24h_change":1.5},
                       "usdc":{"usd":0.99987},
                       "bad":{"usd":"x"},
                       "none":{"usd_24h_change":1}}"#;
        let quotes = parse_quotes(body).unwrap();
        let (price, before) = quote(&quotes["ethereum"]).unwrap();
        assert_eq!(price.to_string(), "3686100000000000000000");
        // 3686.1 / 1.015 rounded down.
        assert_eq!(before.unwrap().to_string(), "3631625615763546798029");
        let (price, before) = quote(&quotes["usdc"]).unwrap();
        assert_eq!(price.to_string(), "999870000000000000");
        assert_eq!(before, None);
        assert!(quote(&quotes["bad"]).is_none());
        assert!(quote(&quotes["none"]).is_none());
    }

    #[test]
    fn a_change_that_does_not_parse_leaves_only_the_price() {
        let quotes = parse_quotes(br#"{"a":{"usd":2,"usd_24h_change":null}}"#).unwrap();
        let (price, before) = quote(&quotes["a"]).unwrap();
        assert_eq!(price.to_string(), "2000000000000000000");
        assert_eq!(before, None);
    }

    #[test]
    fn history_points_become_seconds_and_integers() {
        let points = parse_history(
            br#"{"prices":[[1765188000000,3512.4],[1765188300000.0,3.5e3],[1765188600123,1]]}"#,
        )
        .unwrap();
        assert_eq!(
            points.iter().map(|p| p.at).collect::<Vec<_>>(),
            [1_765_188_000, 1_765_188_300, 1_765_188_600]
        );
        assert_eq!(points[0].usd_e18.to_string(), "3512400000000000000000");
        assert_eq!(points[1].usd_e18.to_string(), "3500000000000000000000");
    }

    #[test]
    fn malformed_history_is_refused_whole() {
        for bad in [
            &br#"{"prices":[[1,"x"]]}"#[..],
            br#"{"prices":[[1]]}"#,
            br#"{"prices":[[-1,1.0]]}"#,
            br#"{"prices":[[1,-1.0]]}"#,
            br#"{}"#,
            b"not json",
        ] {
            assert_eq!(parse_history(bad).err(), Some(PriceError::Malformed));
        }
    }

    #[test]
    fn debug_output_hides_the_key() {
        let key = SecretString::from("cg-secret-key".to_owned());
        let source = CoinGecko::new(Some(key), TokenList::embedded().unwrap()).unwrap();
        assert!(!format!("{source:?}").contains("cg-secret-key"));
    }
}
