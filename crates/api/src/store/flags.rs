use alloy_primitives::{Address, B256};
use sqlx::PgPool;
use vigil_watcher::error::StoreError as WatcherStoreError;
use vigil_watcher::facts::FlagFacts;
use vigil_watcher::store::FlagStore;
use vigil_watcher::types::{ChainId, Cursor, Flag, FlagKind, HOURLY_SECS, NewFlag, VaultWatch};

use super::{RETENTION_SECS, Store, StoreError, to_i64, to_u64};

/// One page of the global feed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FeedPage {
    pub flags: Vec<Flag>,
    pub has_more: bool,
}

/// The newest block the watcher finished on a chain.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WatcherHead {
    pub chain_id: u64,
    pub block_number: u64,
}

fn kind_from_str(kind: &str) -> Option<FlagKind> {
    Some(match kind {
        "proxy_upgrade" => FlagKind::ProxyUpgrade,
        "ownership_change" => FlagKind::OwnershipChange,
        "transfer_burst" => FlagKind::TransferBurst,
        "hacked_list" => FlagKind::HackedList,
        "vault_tx_queued" => FlagKind::VaultTxQueued,
        "vault_config_change" => FlagKind::VaultConfigChange,
        "vault_no_expiry" => FlagKind::VaultNoExpiry,
        _ => return None,
    })
}

fn address(bytes: &[u8]) -> Result<Address, StoreError> {
    Address::try_from(bytes).map_err(|_| StoreError::OutOfRange)
}

struct Row {
    id: i64,
    chain_id: i64,
    address: Vec<u8>,
    kind: String,
    block_number: i64,
    tx_hash: Option<Vec<u8>>,
    log_index: Option<i64>,
    published_at: i64,
    facts: String,
}

impl Row {
    fn into_flag(self) -> Result<Flag, StoreError> {
        let kind = kind_from_str(&self.kind).ok_or(StoreError::OutOfRange)?;
        Ok(Flag {
            id: to_u64(self.id)?,
            flag: NewFlag::new(
                to_u64(self.chain_id)?,
                address(&self.address)?,
                to_u64(self.block_number)?,
                self.tx_hash
                    .as_deref()
                    .map(B256::try_from)
                    .transpose()
                    .map_err(|_| StoreError::OutOfRange)?,
                self.log_index.map(to_u64).transpose()?,
                FlagFacts::from_json(kind, &self.facts).map_err(|_| StoreError::OutOfRange)?,
            ),
            severity: kind.severity(),
            published_at: to_u64(self.published_at)?,
        })
    }
}

impl Store {
    /// Flags newer than `since` and published within the retention, oldest first.
    ///
    /// `Ok(None)` means `since` is a cursor the feed no longer holds or never issued.
    pub async fn feed(
        &self,
        since: Option<u64>,
        now: u64,
        limit: usize,
    ) -> Result<Option<FeedPage>, StoreError> {
        let oldest = to_i64(now.saturating_sub(RETENTION_SECS))?;
        if let Some(since) = since.filter(|since| *since > 0) {
            let cursor = sqlx::query_scalar!(
                r#"SELECT EXTRACT(EPOCH FROM published_at)::bigint AS "published_at!"
                   FROM flags WHERE id = $1"#,
                to_i64(since)?
            )
            .fetch_optional(&self.pool)
            .await?;
            if cursor.is_none_or(|published| published < oldest) {
                return Ok(None);
            }
        }
        let fetch = to_i64(u64::try_from(limit).map_err(|_| StoreError::OutOfRange)? + 1)?;
        let rows = sqlx::query_as!(
            Row,
            r#"SELECT id, chain_id, address, kind, block_number, tx_hash, log_index,
                      EXTRACT(EPOCH FROM published_at)::bigint AS "published_at!",
                      facts::text AS "facts!"
               FROM flags
               WHERE id > $1 AND published_at >= to_timestamp($2::bigint::double precision)
               ORDER BY id
               LIMIT $3"#,
            to_i64(since.unwrap_or(0))?,
            oldest,
            fetch
        )
        .fetch_all(&self.pool)
        .await?;
        let has_more = rows.len() > limit;
        let flags = rows
            .into_iter()
            .take(limit)
            .map(Row::into_flag)
            .collect::<Result<_, _>>()?;
        Ok(Some(FeedPage { flags, has_more }))
    }

    pub async fn watcher_heads(&self) -> Result<Vec<WatcherHead>, StoreError> {
        sqlx::query!("SELECT chain_id, block_number FROM watcher_cursors ORDER BY chain_id")
            .fetch_all(&self.pool)
            .await?
            .into_iter()
            .map(|row| {
                Ok(WatcherHead {
                    chain_id: to_u64(row.chain_id)?,
                    block_number: to_u64(row.block_number)?,
                })
            })
            .collect()
    }
}

pub(super) async fn prune(pool: &PgPool, now: u64) -> Result<(), StoreError> {
    sqlx::query!(
        "DELETE FROM flags WHERE published_at < to_timestamp($1::bigint::double precision)",
        to_i64(now.saturating_sub(RETENTION_SECS))?
    )
    .execute(pool)
    .await?;
    Ok(())
}

fn unavailable(_: impl std::fmt::Debug) -> WatcherStoreError {
    WatcherStoreError::Unavailable
}

impl FlagStore for Store {
    /// Appends in one transaction. A single watcher writes, so ids become visible in the
    /// order they are assigned, which the feed's cursor relies on.
    async fn append_flags(
        &self,
        flags: Vec<NewFlag>,
        published_at: u64,
    ) -> Result<Vec<Flag>, WatcherStoreError> {
        let published = to_i64(published_at).map_err(unavailable)?;
        let mut tx = self.pool.begin().await.map_err(unavailable)?;
        let mut inserted = Vec::new();
        for new in flags {
            let kind = new.kind.as_str();
            let facts = new.facts.to_json().map_err(unavailable)?;
            let id = sqlx::query_scalar!(
                r#"INSERT INTO flags
                       (chain_id, address, kind, severity, block_number, tx_hash, log_index,
                        published_at, facts)
                   SELECT $1::bigint, $2::bytea, $3::text, $4::text, $5::bigint, $6::bytea,
                          $7::bigint, to_timestamp($8::bigint::double precision), $9::text::jsonb
                   WHERE NOT ($10::boolean AND EXISTS (
                       SELECT 1 FROM flags
                       WHERE chain_id = $1 AND address = $2 AND kind = $3
                         AND published_at > to_timestamp($8::bigint::double precision)
                                            - make_interval(secs => $11::bigint::double precision)))
                   ON CONFLICT ON CONSTRAINT flags_one_per_fact DO NOTHING
                   RETURNING id"#,
                to_i64(new.chain_id).map_err(unavailable)?,
                new.address.as_slice(),
                kind,
                new.severity().as_str(),
                to_i64(new.block_number).map_err(unavailable)?,
                new.tx_hash.as_ref().map(|hash| hash.as_slice()),
                new.log_index.map(to_i64).transpose().map_err(unavailable)?,
                published,
                facts,
                new.hourly_limited(),
                to_i64(HOURLY_SECS).map_err(unavailable)?
            )
            .fetch_optional(&mut *tx)
            .await
            .map_err(unavailable)?;
            if let Some(id) = id {
                inserted.push(Flag {
                    id: to_u64(id).map_err(unavailable)?,
                    severity: new.severity(),
                    flag: new,
                    published_at,
                });
            }
        }
        tx.commit().await.map_err(unavailable)?;
        Ok(inserted)
    }

    async fn flags_since(&self, since: u64, limit: usize) -> Result<Vec<Flag>, WatcherStoreError> {
        let rows = sqlx::query_as!(
            Row,
            r#"SELECT id, chain_id, address, kind, block_number, tx_hash, log_index,
                      EXTRACT(EPOCH FROM published_at)::bigint AS "published_at!",
                      facts::text AS "facts!"
               FROM flags WHERE id > $1 ORDER BY id LIMIT $2"#,
            to_i64(since).map_err(unavailable)?,
            to_i64(u64::try_from(limit).map_err(unavailable)?).map_err(unavailable)?
        )
        .fetch_all(&self.pool)
        .await
        .map_err(unavailable)?;
        rows.into_iter()
            .map(|row| row.into_flag().map_err(unavailable))
            .collect()
    }

    async fn cursor(&self, chain_id: ChainId) -> Result<Option<Cursor>, WatcherStoreError> {
        let row = sqlx::query!(
            "SELECT block_number, block_hash FROM watcher_cursors WHERE chain_id = $1",
            to_i64(chain_id).map_err(unavailable)?
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(unavailable)?;
        row.map(|row| {
            Ok(Cursor {
                block_number: to_u64(row.block_number).map_err(unavailable)?,
                block_hash: B256::try_from(row.block_hash.as_slice()).map_err(unavailable)?,
            })
        })
        .transpose()
    }

    async fn save_cursor(
        &self,
        chain_id: ChainId,
        cursor: Cursor,
    ) -> Result<(), WatcherStoreError> {
        sqlx::query!(
            r#"INSERT INTO watcher_cursors (chain_id, block_number, block_hash)
               VALUES ($1, $2, $3)
               ON CONFLICT (chain_id)
               DO UPDATE SET block_number = EXCLUDED.block_number,
                             block_hash = EXCLUDED.block_hash"#,
            to_i64(chain_id).map_err(unavailable)?,
            to_i64(cursor.block_number).map_err(unavailable)?,
            cursor.block_hash.as_slice()
        )
        .execute(&self.pool)
        .await
        .map_err(unavailable)?;
        Ok(())
    }

    async fn active_vaults(
        &self,
        chain_id: ChainId,
        now: u64,
    ) -> Result<Vec<VaultWatch>, WatcherStoreError> {
        let rows = sqlx::query!(
            r#"SELECT safe, delay_module,
                      EXTRACT(EPOCH FROM expires_at)::bigint AS "expires_at!"
               FROM vault_watch
               WHERE chain_id = $1 AND expires_at > to_timestamp($2::bigint::double precision)"#,
            to_i64(chain_id).map_err(unavailable)?,
            to_i64(now).map_err(unavailable)?
        )
        .fetch_all(&self.pool)
        .await
        .map_err(unavailable)?;
        rows.into_iter()
            .map(|row| {
                Ok(VaultWatch {
                    chain_id,
                    safe: address(&row.safe).map_err(unavailable)?,
                    delay_module: address(&row.delay_module).map_err(unavailable)?,
                    expires_at: to_u64(row.expires_at).map_err(unavailable)?,
                })
            })
            .collect()
    }
}
