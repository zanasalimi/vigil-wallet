use alloy_primitives::Address;
use sqlx::PgPool;

use super::{Store, StoreError, VAULT_WATCH_SECS, to_i64};

impl Store {
    /// Adds a vault to the watch set for 30 days, or extends the entry it already has.
    pub async fn watch_vault(
        &self,
        chain_id: u64,
        safe: Address,
        delay_module: Address,
        now: u64,
    ) -> Result<(), StoreError> {
        sqlx::query!(
            r#"INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
               VALUES ($1, $2, $3, to_timestamp($4::bigint::double precision))
               ON CONFLICT (chain_id, safe, delay_module)
               DO UPDATE SET expires_at = EXCLUDED.expires_at"#,
            to_i64(chain_id)?,
            safe.as_slice(),
            delay_module.as_slice(),
            to_i64(now.saturating_add(VAULT_WATCH_SECS))?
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
