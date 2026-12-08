//! Environment configuration, validated before anything connects or listens.

use std::net::SocketAddr;

use secrecy::{ExposeSecret, SecretString};
use tracing::level_filters::LevelFilter;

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
    fn names_each_missing_variable() {
        for name in ["VIGIL_LISTEN_ADDR", "DATABASE_URL", "REDIS_URL"] {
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
        ] {
            assert_eq!(
                serve(&with(name, value)).unwrap_err(),
                ConfigError::Invalid(name)
            );
        }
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
}
