use alloy_primitives::Address;
use sqlx::PgPool;

use super::{
    Store, StoreError, VAULT_WATCH_LIMIT_MAINNET, VAULT_WATCH_LIMIT_TESTNET, VAULT_WATCH_SECS,
    to_i64,
};
use crate::chain::is_testnet;

impl Store {
    /// Adds a vault to the watch set for 30 days, or extends the entry it already has.
    ///
    /// When the chain already holds its limit of live entries, a new vault takes the place of
    /// the entry that was renewed longest ago. Refusing instead would let whoever fills the set
    /// once, with vaults of their own that cost a few cents each, keep every later user out for
    /// as long as they pay a proof of work a month. Each chain counts alone, so filling one
    /// cannot crowd out another.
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
        sqlx::query!(
            r#"WITH live AS (
                   SELECT count(*) AS n FROM vault_watch
                   WHERE chain_id = $1
                     AND expires_at > to_timestamp($5::bigint::double precision)
               ),
               known AS (
                   SELECT 1 FROM vault_watch
                   WHERE chain_id = $1 AND safe = $2 AND delay_module = $3
               ),
               evicted AS (
                   DELETE FROM vault_watch
                   WHERE (chain_id, safe, delay_module) IN (
                       SELECT chain_id, safe, delay_module FROM vault_watch
                       WHERE chain_id = $1
                       ORDER BY expires_at
                       LIMIT GREATEST((SELECT n FROM live) - $6::bigint + 1, 0)
                   )
                   AND NOT EXISTS (SELECT 1 FROM known)
               )
               INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
               VALUES ($1, $2, $3, to_timestamp($4::bigint::double precision))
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
        Ok(())
    }
}

pub(super) async fn prune(pool: &PgPool, now: u64) -> Result<(), StoreError> {
    sqlx::query!(
        "DELETE FROM vault_watch WHERE expires_at < to_timestamp($1::bigint::double precision)",
        to_i64(now)?
    )
    .execute(pool)
    .await?;
    Ok(())
}
