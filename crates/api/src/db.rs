//! Postgres pools, the one-shot migration runner and the API's startup schema check.

use std::str::FromStr;
use std::time::Duration;

use secrecy::{ExposeSecret, SecretString};
use sqlx::migrate::{Migrate, MigrateError, Migrator};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{ConnectOptions, PgPool};

use crate::retry::with_retries;

pub static MIGRATOR: Migrator = sqlx::migrate!();

const API_MAX_CONNECTIONS: u32 = 10;
const ACQUIRE_TIMEOUT: Duration = Duration::from_secs(2);
const API_STATEMENT_TIMEOUT_MS: &str = "5000";
/// Postgres's code for a missing table: the migration history does not exist yet.
const UNDEFINED_TABLE: &str = "42P01";

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("DATABASE_URL could not be parsed")]
    InvalidUrl,
    #[error("could not connect to Postgres")]
    Connect,
    #[error("applying migrations failed")]
    Migrate,
}

#[derive(Debug, thiserror::Error)]
pub enum SchemaError {
    #[error("the database has not been migrated")]
    NotMigrated,
    #[error("the database schema does not match this release")]
    VersionMismatch,
    #[error("a migration failed part way and must be fixed before the API can start")]
    Dirty,
    #[error("could not read the migration history")]
    Unavailable,
}

/// A pool for serving requests: bounded size, and no statement can hold a connection forever.
pub async fn connect_api(url: &SecretString) -> Result<PgPool, DbError> {
    let options = options(url)?.options([("statement_timeout", API_STATEMENT_TIMEOUT_MS)]);
    connect(
        PgPoolOptions::new().max_connections(API_MAX_CONNECTIONS),
        options,
    )
    .await
}

/// A pool for the schema owner. Migrations may run long, so there is no statement timeout.
pub async fn connect_owner(url: &SecretString) -> Result<PgPool, DbError> {
    connect(PgPoolOptions::new().max_connections(1), options(url)?).await
}

/// Applies pending migrations under sqlx's advisory lock, so concurrent runners serialise.
pub async fn migrate(url: &SecretString) -> Result<(), DbError> {
    let pool = connect_owner(url).await?;
    let applied = MIGRATOR.run(&pool).await.map_err(|_| DbError::Migrate);
    pool.close().await;
    applied
}

/// The API never migrates; it refuses to run against a schema other than the one it embeds.
pub async fn check_schema(pool: &PgPool) -> Result<(), SchemaError> {
    let mut conn = pool.acquire().await.map_err(|_| SchemaError::Unavailable)?;
    let table = MIGRATOR.table_name.as_ref();
    if conn.dirty_version(table).await.map_err(classify)?.is_some() {
        return Err(SchemaError::Dirty);
    }
    let applied = conn
        .list_applied_migrations(table)
        .await
        .map_err(classify)?;
    let (Some(applied), Some(embedded)) = (applied.last(), MIGRATOR.iter().last()) else {
        return Err(SchemaError::NotMigrated);
    };
    if applied.version == embedded.version && applied.checksum == embedded.checksum {
        Ok(())
    } else {
        Err(SchemaError::VersionMismatch)
    }
}

fn classify(error: MigrateError) -> SchemaError {
    let missing_table = matches!(
        &error,
        MigrateError::Execute(sqlx::Error::Database(db)) if db.code().as_deref() == Some(UNDEFINED_TABLE)
    );
    if missing_table {
        SchemaError::NotMigrated
    } else {
        SchemaError::Unavailable
    }
}

fn options(url: &SecretString) -> Result<PgConnectOptions, DbError> {
    // Statement text can quote request data, so sqlx never logs it.
    Ok(PgConnectOptions::from_str(url.expose_secret())
        .map_err(|_| DbError::InvalidUrl)?
        .disable_statement_logging())
}

async fn connect(pool: PgPoolOptions, options: PgConnectOptions) -> Result<PgPool, DbError> {
    let pool = pool.acquire_timeout(ACQUIRE_TIMEOUT);
    with_retries(|| pool.clone().connect_with(options.clone()))
        .await
        .map_err(|_| DbError::Connect)
}
