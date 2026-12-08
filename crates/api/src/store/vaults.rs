use alloy_primitives::Address;
use sqlx::PgPool;

use super::{Store, StoreError, VAULT_WATCH_LIMIT, VAULT_WATCH_SECS, to_i64};

impl Store {
    /// Adds a vault to the watch set for 30 days, or extends the entry it already has.
    ///
    /// Returns `false` without writing when the set already holds `VAULT_WATCH_LIMIT` live
    /// entries and this vault is not one of them, so extending never fails but growing does.
    pub async fn watch_vault(
        &self,
        chain_id: u64,
        safe: Address,
        delay_module: Address,
        now: u64,
    ) -> Result<bool, StoreError> {
        let accepted = sqlx::query_scalar!(
            r#"INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
               SELECT $1::bigint, $2::bytea, $3::bytea,
                      to_timestamp($4::bigint::double precision)
               WHERE EXISTS (SELECT 1 FROM vault_watch
                             WHERE chain_id = $1 AND safe = $2 AND delay_module = $3)
                  OR (SELECT count(*) FROM vault_watch
                      WHERE expires_at > to_timestamp($5::bigint::double precision)) < $6::bigint
               ON CONFLICT (chain_id, safe, delay_module)
               DO UPDATE SET expires_at = EXCLUDED.expires_at
               RETURNING 1 AS "accepted!""#,
            to_i64(chain_id)?,
            safe.as_slice(),
            delay_module.as_slice(),
            to_i64(now.saturating_add(VAULT_WATCH_SECS))?,
            to_i64(now)?,
            to_i64(VAULT_WATCH_LIMIT)?
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(accepted.is_some())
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
