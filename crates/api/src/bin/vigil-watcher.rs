//! The contract watcher, wired to the Postgres flag store the API serves `/v1/flags` from.
//!
//! The store is chosen by the environment: with `DATABASE_URL` flags go to Postgres, without
//! it they stay in memory, which is what fixture runs and local experiments want. Everything
//! else, the chain source included, is the watcher library's own configuration.

#![forbid(unsafe_code)]

use std::process::ExitCode;

use secrecy::SecretString;
use tracing::level_filters::LevelFilter;
use vigil_api::config::MigrateConfig;
use vigil_api::db;
use vigil_api::push_wake::{ExpoGateway, PushWake};
use vigil_api::store::Store;
use vigil_api::telemetry;
use vigil_watcher::runner::{self, LogWake};
use vigil_watcher::store::MemoryStore;

#[tokio::main]
async fn main() -> ExitCode {
    let config = std::env::var_os("DATABASE_URL")
        .is_some()
        .then(MigrateConfig::from_env);
    let level = config
        .as_ref()
        .and_then(|config| config.as_ref().ok())
        .map_or(LevelFilter::INFO, |config| config.log_level);
    // Fails only if a subscriber is already installed, which leaves logging working.
    let _ = tracing::subscriber::set_global_default(telemetry::subscriber(level, std::io::stdout));
    telemetry::install_panic_hook();

    let outcome = match config {
        Some(Ok(config)) => run_on_postgres(config).await,
        Some(Err(_)) => Err("DATABASE_URL is not usable".to_owned()),
        None => {
            tracing::warn!(
                event = "memory_store",
                "DATABASE_URL is not set, flags are kept in memory"
            );
            runner::run(MemoryStore::new(), LogWake)
                .await
                .map_err(|error| runner::failure_kind(&error).to_owned())
        }
    };
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(reason) => {
            // Reasons are fixed texts: the underlying errors can repeat a URL with its key.
            tracing::error!(event = "watcher_failed", "{reason}");
            ExitCode::FAILURE
        }
    }
}

async fn run_on_postgres(config: MigrateConfig) -> Result<(), String> {
    let pool = db::connect_api(&config.database_url)
        .await
        .map_err(|_| "could not connect to the database".to_owned())?;
    db::check_schema(&pool)
        .await
        .map_err(|_| "the database schema does not match this release".to_owned())?;
    // The access token is optional: Expo accepts unauthenticated sends unless the project
    // turned on enhanced security.
    let access_token = std::env::var("EXPO_ACCESS_TOKEN")
        .ok()
        .filter(|token| !token.is_empty())
        .map(SecretString::from);
    let gateway =
        ExpoGateway::new(access_token).map_err(|_| "could not build the push client".to_owned())?;
    let store = Store::new(pool.clone());
    let outcome = runner::run(store.clone(), PushWake::new(gateway, store))
        .await
        .map_err(|error| runner::failure_kind(&error).to_owned());
    pool.close().await;
    outcome
}
