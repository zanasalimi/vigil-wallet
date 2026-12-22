//! Environment configuration, validated before anything connects or listens.

use std::net::SocketAddr;
use std::path::PathBuf;

use secrecy::{ExposeSecret, SecretString};
use url::Url;

use crate::chain::is_supported;
use tracing::level_filters::LevelFilter;

/// The contract's default: about a million hashes, a fraction of a second on a phone.
pub const DEFAULT_POW_DIFFICULTY: u8 = 20;

/// Blocks per log request: what free RPC plans answer without a range error.
pub const DEFAULT_LOG_CHUNK_BLOCKS: u64 = 2_000;
const MAX_LOG_CHUNK_BLOCKS: u64 = 100_000;
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ConfigError {
    #[error("required environment variable {0} is not set")]
    Missing(&'static str),
    #[error("environment variable {0} has an invalid value")]
    Invalid(&'static str),
}

/// Settings for `vigil-api serve`.
#[derive(Debug)]
pub struct ServeConfig {
    pub listen_addr: SocketAddr,
    pub database_url: SecretString,
    pub redis_url: SecretString,
    /// `scheme://host[:port]` clients put in their requests, which every request hash covers.
    pub public_origin: String,
    /// File holding the base64url Ed25519 seed that signs responses.
    pub signing_key_file: PathBuf,
    /// Lets the API start with the public development key. Only for a local server.
    pub allow_dev_key: bool,
    /// Without a key the API has no chain access and answers /// chain endpoints as unavailable.
    pub alchemy_api_key: Option<SecretString>,
    /// Endpoints that replace the Alchemy one for a chain, such as a node that serves wide
    /// log ranges for a test network where a free key allows only a few blocks.
    pub rpc_urls: Vec<(u64, Url)>,
    /// Endpoints the simulator and its probe use instead, for a chain whose log endpoint is
    /// unreliable for state reads. A chain without one simulates through `rpc_urls`.
    pub sim_rpc_urls: Vec<(u64, Url)>,
    /// Without a key the API has no price source and answers price endpoints as unavailable.
    pub coingecko_api_key: Option<SecretString>,
    /// Lets the approvals history come from Etherscan's log index on the chains its free plan
    /// serves. Without it those chains are scanned through the RPC.
    pub etherscan_api_key: Option<SecretString>,
    /// Leading zero bits every protected request must prove.
    pub pow_difficulty: u8,
    /// Blocks per `eth_getLogs` request of the approvals scan.
    pub log_chunk_blocks: u64,
    pub log_level: LevelFilter,
}

/// Settings for `vigil-api migrate`.
#[derive(Debug)]
pub struct MigrateConfig {
    pub database_url: SecretString,
    pub log_level: LevelFilter,
}

impl ServeConfig {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        Ok(Self {
            listen_addr: listen_addr(&lookup)?,
            database_url: database_url(&lookup)?,
            redis_url: url(&lookup, "REDIS_URL", &["redis://", "rediss://"])?,
            public_origin: public_origin(&lookup)?,
            signing_key_file: PathBuf::from(required(&lookup, "VIGIL_SIGNING_KEY_FILE")?),
            allow_dev_key: allow_dev_key(&lookup)?,
            alchemy_api_key: api_key(&lookup, "ALCHEMY_API_KEY")?,
            rpc_urls: chain_urls(&lookup, "VIGIL_RPC_URLS")?,
            sim_rpc_urls: chain_urls(&lookup, "VIGIL_SIM_RPC_URLS")?,
            coingecko_api_key: api_key(&lookup, "COINGECKO_API_KEY")?,
            etherscan_api_key: api_key(&lookup, "ETHERSCAN_API_KEY")?,
            pow_difficulty: pow_difficulty(&lookup)?,
            log_chunk_blocks: log_chunk_blocks(&lookup)?,
            log_level: log_level(&lookup)?,
        })
    }
}

impl MigrateConfig {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        Ok(Self {
            database_url: database_url(&lookup)?,
            log_level: log_level(&lookup)?,
        })
    }
}

/// The address the container healthcheck probes: the listen address, through loopback when
/// the server listens on every interface.
pub fn probe_addr_from_env() -> Result<SocketAddr, ConfigError> {
    let mut addr = listen_addr(&|name: &str| std::env::var(name).ok())?;
    if addr.ip().is_unspecified() {
        addr.set_ip(std::net::Ipv4Addr::LOCALHOST.into());
    }
    Ok(addr)
}

fn required(
    lookup: &impl Fn(&str) -> Option<String>,
    name: &'static str,
) -> Result<String, ConfigError> {
    match lookup(name) {
        Some(value) if !value.trim().is_empty() => Ok(value),
        _ => Err(ConfigError::Missing(name)),
    }
}

/// `VIGIL_RPC_URLS` and `VIGIL_SIM_RPC_URLS`: `chain_id=https://host/path` pairs, comma
/// separated. Each chain at most once, each one supported, and no credentials in the URL,
/// which would reach the logs.
fn chain_urls(
    lookup: &impl Fn(&str) -> Option<String>,
    name: &'static str,
) -> Result<Vec<(u64, Url)>, ConfigError> {
    let Some(value) = lookup(name).filter(|value| !value.trim().is_empty()) else {
        return Ok(Vec::new());
    };
    let mut urls: Vec<(u64, Url)> = Vec::new();
    for pair in value.split(',') {
        let (id, url) = pair
            .trim()
            .split_once('=')
            .ok_or(ConfigError::Invalid(name))?;
        let id: u64 = id.trim().parse().map_err(|_| ConfigError::Invalid(name))?;
        let url = Url::parse(url.trim()).map_err(|_| ConfigError::Invalid(name))?;
        let plain = url.scheme() == "https"
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none();
        if !plain || !is_supported(id) || urls.iter().any(|(seen, _)| *seen == id) {
            return Err(ConfigError::Invalid(name));
        }
        urls.push((id, url));
    }
    Ok(urls)
}

fn listen_addr(lookup: &impl Fn(&str) -> Option<String>) -> Result<SocketAddr, ConfigError> {
    const NAME: &str = "VIGIL_LISTEN_ADDR";
    required(lookup, NAME)?
        .parse()
        .map_err(|_| ConfigError::Invalid(NAME))
}

fn database_url(lookup: &impl Fn(&str) -> Option<String>) -> Result<SecretString, ConfigError> {
    url(lookup, "DATABASE_URL", &["postgres://", "postgresql://"])
}

fn url(
    lookup: &impl Fn(&str) -> Option<String>,
    name: &'static str,
    schemes: &[&str],
) -> Result<SecretString, ConfigError> {
    let value = SecretString::from(required(lookup, name)?);
    let exposed = value.expose_secret();
    let has_host = schemes
        .iter()
        .filter_map(|scheme| exposed.strip_prefix(scheme))
        .any(|rest| !rest.is_empty());
    if has_host {
        Ok(value)
    } else {
        Err(ConfigError::Invalid(name))
    }
}

fn public_origin(lookup: &impl Fn(&str) -> Option<String>) -> Result<String, ConfigError> {
    const NAME: &str = "VIGIL_PUBLIC_ORIGIN";
    let origin = required(lookup, NAME)?;
    if vigil_core::request::is_canonical_origin(&origin) {
        Ok(origin)
    } else {
        Err(ConfigError::Invalid(NAME))
    }
}

/// An optional provider key. The charset is what both providers issue; anything else could
/// change the URL or header it is placed in.
fn api_key(
    lookup: &impl Fn(&str) -> Option<String>,
    name: &'static str,
) -> Result<Option<SecretString>, ConfigError> {
    match lookup(name) {
        None => Ok(None),
        Some(value) if value.trim().is_empty() => Ok(None),
        Some(value) => {
            let valid = value.len() <= 128
                && value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
            if valid {
                Ok(Some(SecretString::from(value)))
            } else {
                Err(ConfigError::Invalid(name))
            }
        }
    }
}

fn pow_difficulty(lookup: &impl Fn(&str) -> Option<String>) -> Result<u8, ConfigError> {
    const NAME: &str = "VIGIL_POW_DIFFICULTY";
    match lookup(NAME) {
        None => Ok(DEFAULT_POW_DIFFICULTY),
        Some(value) => value
            .parse::<u8>()
            .ok()
            .filter(|difficulty| *difficulty <= vigil_core::request::MAX_DIFFICULTY)
            .ok_or(ConfigError::Invalid(NAME)),
    }
}

fn log_chunk_blocks(lookup: &impl Fn(&str) -> Option<String>) -> Result<u64, ConfigError> {
    const NAME: &str = "VIGIL_LOG_CHUNK_BLOCKS";
    match lookup(NAME) {
        None => Ok(DEFAULT_LOG_CHUNK_BLOCKS),
        Some(value) => value
            .parse::<u64>()
            .ok()
            .filter(|blocks| (1..=MAX_LOG_CHUNK_BLOCKS).contains(blocks))
            .ok_or(ConfigError::Invalid(NAME)),
    }
}

/// An explicit opt-in: only `1` allows it, and an unset or empty value does not.
fn allow_dev_key(lookup: &impl Fn(&str) -> Option<String>) -> Result<bool, ConfigError> {
    const NAME: &str = "VIGIL_ALLOW_DEV_KEY";
    match lookup(NAME).as_deref() {
        None | Some("" | "0") => Ok(false),
        Some("1") => Ok(true),
        Some(_) => Err(ConfigError::Invalid(NAME)),
    }
}

fn log_level(lookup: &impl Fn(&str) -> Option<String>) -> Result<LevelFilter, ConfigError> {
    const NAME: &str = "VIGIL_LOG_LEVEL";
    match lookup(NAME).as_deref() {
        None | Some("info") => Ok(LevelFilter::INFO),
        Some("error") => Ok(LevelFilter::ERROR),
        Some("warn") => Ok(LevelFilter::WARN),
        Some("debug") => Ok(LevelFilter::DEBUG),
        Some("trace") => Ok(LevelFilter::TRACE),
        Some(_) => Err(ConfigError::Invalid(NAME)),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    const PASSWORD: &str = "s3cr3t-pa55word";

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |name| map.get(name).cloned()
    }

    fn complete() -> Vec<(&'static str, String)> {
        vec![
            ("VIGIL_LISTEN_ADDR", "0.0.0.0:8080".to_owned()),
            (
                "DATABASE_URL",
                format!("postgres://vigil_api:{PASSWORD}@postgres:5432/vigil"),
            ),
            ("REDIS_URL", format!("redis://:{PASSWORD}@redis:6379")),
            ("VIGIL_PUBLIC_ORIGIN", "https://api.example.org".to_owned()),
            (
                "VIGIL_SIGNING_KEY_FILE",
                "/run/secrets/signing_key".to_owned(),
            ),
        ]
    }

    fn without(name: &str) -> Vec<(&'static str, String)> {
        complete().into_iter().filter(|(k, _)| *k != name).collect()
    }

    fn with(name: &'static str, value: &str) -> Vec<(&'static str, String)> {
        let mut vars = without(name);
        vars.push((name, value.to_owned()));
        vars
    }

    fn serve(vars: &[(&'static str, String)]) -> Result<ServeConfig, ConfigError> {
        let pairs: Vec<(&str, &str)> = vars.iter().map(|(k, v)| (*k, v.as_str())).collect();
        ServeConfig::from_lookup(env(&pairs))
    }

    #[test]
    fn reads_a_complete_environment() {
        let config = serve(&complete()).unwrap();
        assert_eq!(config.listen_addr, "0.0.0.0:8080".parse().unwrap());
        assert_eq!(config.log_level, LevelFilter::INFO);
        assert!(config.redis_url.expose_secret().starts_with("redis://"));
    }

    #[test]
    fn the_development_key_is_refused_unless_opted_in() {
        assert!(!serve(&complete()).unwrap().allow_dev_key);
        assert!(
            !serve(&with("VIGIL_ALLOW_DEV_KEY", ""))
                .unwrap()
                .allow_dev_key
        );
        assert!(
            serve(&with("VIGIL_ALLOW_DEV_KEY", "1"))
                .unwrap()
                .allow_dev_key
        );
        assert_eq!(
            serve(&with("VIGIL_ALLOW_DEV_KEY", "yes")).unwrap_err(),
            ConfigError::Invalid("VIGIL_ALLOW_DEV_KEY")
        );
    }

    #[test]
    fn names_each_missing_variable() {
        for name in [
            "VIGIL_LISTEN_ADDR",
            "DATABASE_URL",
            "REDIS_URL",
            "VIGIL_PUBLIC_ORIGIN",
            "VIGIL_SIGNING_KEY_FILE",
        ] {
            assert_eq!(
                serve(&without(name)).unwrap_err(),
                ConfigError::Missing(name)
            );
            assert_eq!(
                serve(&with(name, "  ")).unwrap_err(),
                ConfigError::Missing(name)
            );
        }
    }

    #[test]
    fn rejects_malformed_values() {
        for (name, value) in [
            ("VIGIL_LISTEN_ADDR", "localhost"),
            ("DATABASE_URL", "mysql://u:p@h/db"),
            ("DATABASE_URL", "postgres://"),
            ("REDIS_URL", "http://redis:6379"),
            ("VIGIL_LOG_LEVEL", "verbose"),
            ("VIGIL_PUBLIC_ORIGIN", "https://Api.example.org"),
            ("VIGIL_PUBLIC_ORIGIN", "https://api.example.org/"),
            ("VIGIL_POW_DIFFICULTY", "25"),
            ("VIGIL_POW_DIFFICULTY", "-1"),
            ("VIGIL_LOG_CHUNK_BLOCKS", "0"),
            ("VIGIL_LOG_CHUNK_BLOCKS", "100001"),
            ("VIGIL_LOG_CHUNK_BLOCKS", "many"),
            ("ALCHEMY_API_KEY", "a/b"),
            ("COINGECKO_API_KEY", "key with space"),
            ("ETHERSCAN_API_KEY", "a&apikey=b"),
        ] {
            assert_eq!(
                serve(&with(name, value)).unwrap_err(),
                ConfigError::Invalid(name)
            );
        }
    }

    #[test]
    fn provider_keys_and_difficulty_are_optional_with_defaults() {
        let config = serve(&complete()).unwrap();
        assert!(config.alchemy_api_key.is_none() && config.coingecko_api_key.is_none());
        assert!(config.etherscan_api_key.is_none());
        assert_eq!(config.pow_difficulty, 20);

        let mut vars = complete();
        vars.push(("ALCHEMY_API_KEY", "ak_1-2".to_owned()));
        vars.push(("COINGECKO_API_KEY", "  ".to_owned()));
        vars.push(("ETHERSCAN_API_KEY", "es_Key-9".to_owned()));
        vars.push(("VIGIL_POW_DIFFICULTY", "24".to_owned()));
        let config = serve(&vars).unwrap();
        assert_eq!(config.alchemy_api_key.unwrap().expose_secret(), "ak_1-2");
        assert!(config.coingecko_api_key.is_none());
        assert_eq!(
            config.etherscan_api_key.unwrap().expose_secret(),
            "es_Key-9"
        );
        assert_eq!(config.pow_difficulty, 24);
    }

    #[test]
    fn errors_never_quote_the_value() {
        let error = serve(&with("DATABASE_URL", &format!("mysql://{PASSWORD}"))).unwrap_err();
        assert!(!error.to_string().contains(PASSWORD));
    }

    #[test]
    fn debug_output_hides_secrets() {
        let config = serve(&complete()).unwrap();
        let printed = format!("{config:?}");
        assert!(!printed.contains(PASSWORD));
        assert!(!printed.contains("vigil_api"));
    }

    #[test]
    fn debug_output_hides_the_explorer_key() {
        let mut vars = complete();
        vars.push(("ETHERSCAN_API_KEY", "es_Key-9".to_owned()));
        let printed = format!("{:?}", serve(&vars).unwrap());
        assert!(!printed.contains("es_Key-9"));
    }

    #[test]
    fn migrate_needs_only_the_database() {
        let config = MigrateConfig::from_lookup(env(&[(
            "DATABASE_URL",
            "postgresql://vigil:pw@postgres/vigil",
        )]))
        .unwrap();
        assert_eq!(config.log_level, LevelFilter::INFO);
        assert_eq!(
            MigrateConfig::from_lookup(env(&[])).unwrap_err(),
            ConfigError::Missing("DATABASE_URL")
        );
    }

    #[test]
    fn rpc_urls_default_to_none() {
        assert!(serve(&complete()).unwrap().rpc_urls.is_empty());
    }

    #[test]
    fn rpc_urls_name_an_endpoint_per_supported_chain() {
        let config = serve(&with(
            "VIGIL_RPC_URLS",
            "84532=https://base-sepolia-rpc.publicnode.com, 11155111=https://rpc.example.org/v1",
        ))
        .unwrap();
        let named: Vec<(u64, String)> = config
            .rpc_urls
            .iter()
            .map(|(id, url)| (*id, url.as_str().to_owned()))
            .collect();
        assert_eq!(
            named,
            vec![
                (
                    84_532,
                    "https://base-sepolia-rpc.publicnode.com/".to_owned()
                ),
                (11_155_111, "https://rpc.example.org/v1".to_owned()),
            ]
        );
    }

    #[test]
    fn sim_rpc_urls_default_to_none() {
        assert!(serve(&complete()).unwrap().sim_rpc_urls.is_empty());
    }

    #[test]
    fn sim_rpc_urls_are_read_apart_from_the_log_endpoints() {
        let mut vars = with("VIGIL_RPC_URLS", "84532=https://logs.example.org");
        vars.push((
            "VIGIL_SIM_RPC_URLS",
            "84532=https://sepolia.base.org".to_owned(),
        ));
        let config = serve(&vars).unwrap();
        assert_eq!(config.rpc_urls[0].1.as_str(), "https://logs.example.org/");
        assert_eq!(config.sim_rpc_urls.len(), 1);
        assert_eq!(config.sim_rpc_urls[0].0, 84_532);
        assert_eq!(
            config.sim_rpc_urls[0].1.as_str(),
            "https://sepolia.base.org/"
        );
    }

    #[test]
    fn sim_rpc_urls_refuse_what_rpc_urls_refuse() {
        for value in [
            "84532=http://sepolia.base.org",
            "999=https://rpc.example.org",
            "84532",
            "84532=https://a.example.org,84532=https://b.example.org",
            "84532=https://user:secret@rpc.example.org",
        ] {
            assert_eq!(
                serve(&with("VIGIL_SIM_RPC_URLS", value)).unwrap_err(),
                ConfigError::Invalid("VIGIL_SIM_RPC_URLS"),
                "{value}"
            );
        }
    }

    #[test]
    fn rpc_urls_refuse_anything_but_https_on_a_supported_chain() {
        for value in [
            "84532=http://base-sepolia-rpc.publicnode.com",
            "999=https://rpc.example.org",
            "84532",
            "84532=not a url",
            "base=https://rpc.example.org",
            "84532=https://a.example.org,84532=https://b.example.org",
            "84532=https://user:secret@rpc.example.org",
        ] {
            assert_eq!(
                serve(&with("VIGIL_RPC_URLS", value)).unwrap_err(),
                ConfigError::Invalid("VIGIL_RPC_URLS"),
                "{value}"
            );
        }
    }
}
