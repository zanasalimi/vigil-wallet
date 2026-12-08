#![forbid(unsafe_code)]

use std::process::ExitCode;

use std::io::Write as _;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tokio::net::TcpListener;
use tracing::level_filters::LevelFilter;
use vigil_api::chain::{Chain, NoChain, RpcChain, RpcSettings};
use vigil_api::config::{self, ConfigError, MigrateConfig, ServeConfig};
use vigil_api::db::{self, DbError, SchemaError};
use vigil_api::nonce::NonceEpoch;
use vigil_api::prices::{CoinGecko, PriceSource, Prices, TokenList};
use vigil_api::redis_store::{self, RedisError};
use vigil_api::signing::{self, Signer, SignerError};
use vigil_api::store::{self, Store};
use vigil_api::{AppState, Services, probe, server, system_clock, telemetry};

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
    #[error(transparent)]
    Signer(#[from] SignerError),
    #[error("the nonce store could not be read")]
    NonceStore,
    #[error("a data source could not be set up")]
    Source,
    #[error("could not listen on VIGIL_LISTEN_ADDR")]
    Bind,
}

impl StartupError {
    fn component(&self) -> &'static str {
        match self {
            Self::Config(_) => "config",
            Self::Db(_) | Self::Schema(_) => "postgres",
            Self::Redis(_) | Self::NonceStore => "redis",
            Self::Signer(_) => "signing_key",
            Self::Source => "source",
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
        Some("key") => run_key(std::env::args().skip(2).collect()),
        _ => {
            init_logging(LevelFilter::INFO);
            tracing::error!(
                event = "usage",
                "expected one command: serve, migrate, healthcheck or key"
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
    let signer = Signer::from_file(&config.signing_key_file)?;
    let clock = system_clock();
    // The epoch refresh has its own connection. Sharing one would queue it behind requests
    // while Redis is down, and requests behind it, which stalls health past its time limit.
    let epoch_redis = redis_store::connect(&config.redis_url).await?;
    let nonce_epoch = NonceEpoch::start(epoch_redis, Arc::clone(&clock))
        .await
        .map_err(|_| StartupError::NonceStore)?;
    let chain: Arc<dyn Chain> = match &config.alchemy_api_key {
        Some(key) => Arc::new(
            RpcChain::alchemy(key, RpcSettings::default()).map_err(|_| StartupError::Source)?,
        ),
        None => {
            tracing::warn!(
                event = "no_chain_provider",
                "simulation and approvals are unavailable"
            );
            Arc::new(NoChain)
        }
    };
    let list = TokenList::embedded().map_err(|_| StartupError::Source)?;
    let price_source: Option<Arc<dyn PriceSource>> = match &config.coingecko_api_key {
        Some(key) => Some(Arc::new(
            CoinGecko::new(Some(key.clone()), list.clone()).map_err(|_| StartupError::Source)?,
        )),
        None => {
            tracing::warn!(event = "no_price_source", "prices are unavailable");
            None
        }
    };
    let state = AppState::new(
        pool.clone(),
        redis,
        Services {
            origin: config.public_origin.clone(),
            pow_difficulty: config.pow_difficulty,
            signer,
            chain,
            prices: Prices::new(price_source, list),
            clock: Arc::clone(&clock),
            nonce_epoch,
        },
    );
    tokio::spawn(prune_forever(Store::new(pool.clone()), clock));
    let listener = TcpListener::bind(config.listen_addr)
        .await
        .map_err(|_| StartupError::Bind)?;
    tracing::info!(event = "listening", "serving requests");
    server::serve(
        listener,
        vigil_api::router(state),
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

/// Expired tokens, vaults and old feed rows are dropped hourly. Replicas may all run it.
async fn prune_forever(store: Store, clock: vigil_api::Clock) {
    let mut ticker = tokio::time::interval(Duration::from_secs(3_600));
    loop {
        ticker.tick().await;
        if store::prune(&store, clock()).await.is_err() {
            tracing::warn!(event = "prune_failed", "could not drop expired rows");
        }
    }
}

/// `key generate <file>` creates a signing key file; `key show` reports the public key of the
/// one `VIGIL_SIGNING_KEY_FILE` names. Neither prints the seed.
fn run_key(args: Vec<String>) -> ExitCode {
    let signer = match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["generate", path] => signing::generate_seed_file(&PathBuf::from(path)),
        ["show"] => match std::env::var_os("VIGIL_SIGNING_KEY_FILE") {
            Some(path) => Signer::from_file(&PathBuf::from(path)),
            None => Err(SignerError::Unreadable),
        },
        _ => return ExitCode::from(2),
    };
    let Ok(signer) = signer else {
        return ExitCode::FAILURE;
    };
    let public_key = signer.verifying_key();
    let mut out = std::io::stdout().lock();
    let written = writeln!(out, "kid          {}", signer.kid())
        .and_then(|()| {
            writeln!(
                out,
                "public key   {}",
                signing::encoded_public_key(&public_key)
            )
        })
        .and_then(|()| writeln!(out, "fingerprint  {}", signing::fingerprint(&public_key)));
    if written.is_ok() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
