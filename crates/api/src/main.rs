#![forbid(unsafe_code)]

use std::process::ExitCode;

use tokio::net::TcpListener;
use tracing::level_filters::LevelFilter;
use vigil_api::config::{self, ConfigError, MigrateConfig, ServeConfig};
use vigil_api::db::{self, DbError, SchemaError};
use vigil_api::redis_store::{self, RedisError};
use vigil_api::{AppState, probe, server, telemetry};

#[derive(Debug, thiserror::Error)]
enum StartupError {
    #[error(transparent)]
    Config(#[from] ConfigError),
    #[error(transparent)]
    Db(#[from] DbError),
    #[error(transparent)]
    Schema(#[from] SchemaError),
    #[error(transparent)]
    Redis(#[from] RedisError),
    #[error("could not listen on VIGIL_LISTEN_ADDR")]
    Bind,
}

impl StartupError {
    fn component(&self) -> &'static str {
        match self {
            Self::Config(_) => "config",
            Self::Db(_) | Self::Schema(_) => "postgres",
            Self::Redis(_) => "redis",
            Self::Bind => "listener",
        }
    }
}

fn main() -> ExitCode {
    let command = std::env::args().nth(1);
    let Ok(runtime) = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    else {
        return ExitCode::FAILURE;
    };
    match command.as_deref() {
        Some("serve") => runtime.block_on(run_serve()),
        Some("migrate") => runtime.block_on(run_migrate()),
        // Silent: Docker stores healthcheck output, and only the exit code matters.
        Some("healthcheck") => runtime.block_on(run_healthcheck()),
        _ => {
            init_logging(LevelFilter::INFO);
            tracing::error!(
                event = "usage",
                "expected one command: serve, migrate or healthcheck"
            );
            ExitCode::from(2)
        }
    }
}

fn init_logging(level: LevelFilter) {
    // Fails only if a subscriber is already installed, which leaves logging working.
    let _ = tracing::subscriber::set_global_default(telemetry::subscriber(level, std::io::stdout));
    telemetry::install_panic_hook();
}

fn report(outcome: Result<(), StartupError>) -> ExitCode {
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(
                event = "startup_failed",
                component = error.component(),
                "{error}"
            );
            ExitCode::FAILURE
        }
    }
}

async fn run_serve() -> ExitCode {
    let config = ServeConfig::from_env();
    init_logging(config.as_ref().map_or(LevelFilter::INFO, |c| c.log_level));
    report(serve(config).await)
}

async fn serve(config: Result<ServeConfig, ConfigError>) -> Result<(), StartupError> {
    let config = config?;
    let pool = db::connect_api(&config.database_url).await?;
    db::check_schema(&pool).await?;
    let redis = redis_store::connect(&config.redis_url).await?;
    let listener = TcpListener::bind(config.listen_addr)
        .await
        .map_err(|_| StartupError::Bind)?;
    tracing::info!(event = "listening", "serving requests");
    server::serve(
        listener,
        vigil_api::router(AppState::new(pool.clone(), redis)),
        server::shutdown_signal(),
    )
    .await;
    pool.close().await;
    tracing::info!(event = "stopped", "shutdown complete");
    Ok(())
}

async fn run_migrate() -> ExitCode {
    let config = MigrateConfig::from_env();
    init_logging(config.as_ref().map_or(LevelFilter::INFO, |c| c.log_level));
    let outcome = async {
        db::migrate(&config?.database_url).await?;
        tracing::info!(event = "migrated", "schema is up to date");
        Ok(())
    };
    report(outcome.await)
}

async fn run_healthcheck() -> ExitCode {
    let Ok(addr) = config::probe_addr_from_env() else {
        return ExitCode::FAILURE;
    };
    match probe::check_health(addr).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}
