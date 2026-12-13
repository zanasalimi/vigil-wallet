use alloy_primitives::Address;
use sqlx::PgPool;

use super::{
    Store, StoreError, VAULT_WATCH_GRACE_SECS, VAULT_WATCH_LIMIT_MAINNET,
    VAULT_WATCH_LIMIT_TESTNET, VAULT_WATCH_SECS, to_i64,
};
use crate::chain::is_testnet;

impl Store {
    /// Adds a vault to the watch set for 30 days, or extends the entry it already has.
    ///
    /// A registered vault is never pushed out by a newcomer. Vaults that pass the server's checks
    /// cost a few cents each, so anyone can register thousands; if a full set gave up its oldest
    /// entry to each of them, a thief holding a stolen owner key could evict the victim's vault,
    /// queue a withdrawal and never be seen. Once a chain holds its limit of live entries, a new
    /// vault is turned away instead, which the app shows as alerts that are not active. Each chain
    /// counts alone, so filling one cannot crowd out another. A vault already known, even one
    /// whose entry has lapsed, is extended without needing free room.
    ///
    /// # Errors
    ///
    /// `WatchSetFull` when the chain is at its limit and the vault is not known, and
    /// `Unavailable` when the database fails.
    pub async fn watch_vault(
        &self,
        chain_id: u64,
        safe: Address,
        delay_module: Address,
        now: u64,
    ) -> Result<(), StoreError> {
        let limit = if is_testnet(chain_id) {
            VAULT_WATCH_LIMIT_TESTNET
        } else {
            VAULT_WATCH_LIMIT_MAINNET
        };
        let done = sqlx::query!(
            r#"WITH live AS (
                   SELECT count(*) AS n FROM vault_watch
                   WHERE chain_id = $1
                     AND expires_at > to_timestamp($5::bigint::double precision)
               ),
               known AS (
                   SELECT 1 FROM vault_watch
                   WHERE chain_id = $1 AND safe = $2 AND delay_module = $3
               )
               INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
               SELECT $1, $2, $3, to_timestamp($4::bigint::double precision)
               WHERE EXISTS (SELECT 1 FROM known) OR (SELECT n FROM live) < $6::bigint
               ON CONFLICT (chain_id, safe, delay_module)
               DO UPDATE SET expires_at = EXCLUDED.expires_at"#,
            to_i64(chain_id)?,
            safe.as_slice(),
            delay_module.as_slice(),
            to_i64(now.saturating_add(VAULT_WATCH_SECS))?,
            to_i64(now)?,
            to_i64(limit)?
        )
        .execute(&self.pool)
        .await?;
        if done.rows_affected() == 0 {
            return Err(StoreError::WatchSetFull);
        }
        Ok(())
    }
}

impl Store {
    /// True when the vault has an entry, live or lapsed within the grace period.
    ///
    /// # Errors
    ///
    /// `Unavailable` when the database fails.
    pub async fn is_watched(
        &self,
        chain_id: u64,
        safe: Address,
        delay_module: Address,
    ) -> Result<bool, StoreError> {
        let found = sqlx::query_scalar!(
            r#"SELECT EXISTS (
                   SELECT 1 FROM vault_watch
                   WHERE chain_id = $1 AND safe = $2 AND delay_module = $3
               ) AS "found!""#,
            to_i64(chain_id)?,
            safe.as_slice(),
            delay_module.as_slice()
        )
        .fetch_one(&self.pool)
        .await?;
        Ok(found)
    }

    /// A random sample of live entries for the sweep. Random, so no entry can time its way
    /// past the check, and stateless, so replicas need no coordination.
    ///
    /// # Errors
    ///
    /// `Unavailable` when the database fails, `OutOfRange` for a stored value this release
    /// cannot read.
    pub async fn sample_watched(
        &self,
        now: u64,
        limit: u32,
    ) -> Result<Vec<(u64, Address, Address)>, StoreError> {
        let rows = sqlx::query!(
            "SELECT chain_id, safe, delay_module FROM vault_watch
             WHERE expires_at > to_timestamp($1::bigint::double precision)
             ORDER BY random() LIMIT $2::bigint",
            to_i64(now)?,
            i64::from(limit)
        )
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|row| {
                let address =
                    |bytes: &[u8]| Address::try_from(bytes).map_err(|_| StoreError::OutOfRange);
                Ok((
                    super::to_u64(row.chain_id)?,
                    address(&row.safe)?,
                    address(&row.delay_module)?,
                ))
            })
            .collect()
    }

    /// Removes one entry. Not an error when it is already gone.
    ///
    /// # Errors
    ///
    /// `Unavailable` when the database fails.
    pub async fn unwatch_vault(
        &self,
        chain_id: u64,
        safe: Address,
        delay_module: Address,
    ) -> Result<bool, StoreError> {
        let done = sqlx::query!(
            "DELETE FROM vault_watch WHERE chain_id = $1 AND safe = $2 AND delay_module = $3",
            to_i64(chain_id)?,
            safe.as_slice(),
            delay_module.as_slice()
        )
        .execute(&self.pool)
        .await?;
        Ok(done.rows_affected() > 0)
    }
}

/// Drops entries that lapsed more than the grace period ago.
pub(super) async fn prune(pool: &PgPool, now: u64) -> Result<(), StoreError> {
    sqlx::query!(
        "DELETE FROM vault_watch WHERE expires_at < to_timestamp($1::bigint::double precision)",
        to_i64(now.saturating_sub(VAULT_WATCH_GRACE_SECS))?
    )
    .execute(pool)
    .await?;
    Ok(())
}
