use sqlx::PgPool;

use super::{RETENTION_SECS, Store, StoreError, to_i64, to_u64};
use crate::phishing_import::Lists;

/// Serialises imports, so two replicas loading the same file cannot interleave their rows.
const IMPORT_LOCK: i64 = 0x5669_6769_6c50_4859;

/// A cursor into the change log, the `next` of an earlier page.
pub type PhishingCursor = u64;

/// One page of the phishing lists, already collapsed per domain.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PhishingChanges {
    pub block_add: Vec<String>,
    pub block_remove: Vec<String>,
    pub allow_add: Vec<String>,
    pub allow_remove: Vec<String>,
    pub next: PhishingCursor,
    pub has_more: bool,
    pub source_updated_at: u64,
}

struct Change {
    seq: i64,
    list: String,
    domain: String,
    present: bool,
}

/// What an import changed, in domains.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ImportSummary {
    pub added: u64,
    pub removed: u64,
}

impl Store {
    /// Makes the stored lists equal to `lists`: new domains enter, domains that are gone from
    /// the file leave, and nothing else is written, so importing the same file twice adds no
    /// change for clients to download. The source timestamp becomes the file's own.
    pub async fn import_phishing(
        &self,
        lists: &Lists,
        now: u64,
    ) -> Result<ImportSummary, StoreError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query!("SELECT pg_advisory_xact_lock($1)", IMPORT_LOCK)
            .execute(&mut *tx)
            .await?;
        let changed_at = to_i64(now)?;
        let mut summary = ImportSummary::default();
        for (list, domains) in [("block", &lists.block), ("allow", &lists.allow)] {
            let added = sqlx::query!(
                r#"INSERT INTO phishing_domains (list, domain, present, changed_at)
                   SELECT $1, wanted, true, to_timestamp($3::bigint::double precision)
                   FROM UNNEST($2::text[]) AS wanted
                   WHERE NOT COALESCE(
                       (SELECT present FROM phishing_domains latest
                        WHERE latest.list = $1 AND latest.domain = wanted
                        ORDER BY latest.seq DESC LIMIT 1),
                       false)"#,
                list,
                domains,
                changed_at
            )
            .execute(&mut *tx)
            .await?;
            let removed = sqlx::query!(
                r#"INSERT INTO phishing_domains (list, domain, present, changed_at)
                   SELECT $1, stored.domain, false, to_timestamp($3::bigint::double precision)
                   FROM (SELECT DISTINCT ON (domain) domain, present
                         FROM phishing_domains WHERE list = $1
                         ORDER BY domain, seq DESC) stored
                   WHERE stored.present AND NOT (stored.domain = ANY($2::text[]))"#,
                list,
                domains,
                changed_at
            )
            .execute(&mut *tx)
            .await?;
            summary.added += added.rows_affected();
            summary.removed += removed.rows_affected();
        }
        sqlx::query!(
            r#"INSERT INTO phishing_source (updated_at)
               VALUES (to_timestamp($1::bigint::double precision))
               ON CONFLICT (only_row) DO UPDATE SET updated_at = EXCLUDED.updated_at"#,
            to_i64(lists.updated_at)?
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(summary)
    }

    /// The current lists (`since` absent) or the net changes after `since`.
    ///
    /// `Ok(None)` means `since` is older than the change log keeps, or was never issued.
    /// `Err(Unavailable)` is also returned when no upstream fetch has ever been recorded, so a
    /// list of unknown age is never served as a fresh one.
    pub async fn phishing_changes(
        &self,
        since: Option<PhishingCursor>,
        now: u64,
        limit: usize,
    ) -> Result<Option<PhishingChanges>, StoreError> {
        let source_updated_at = sqlx::query_scalar!(
            r#"SELECT EXTRACT(EPOCH FROM updated_at)::bigint AS "updated_at!" FROM phishing_source"#
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::Unavailable)?;

        if let Some(since) = since.filter(|since| *since > 0) {
            let oldest = to_i64(now.saturating_sub(RETENTION_SECS))?;
            let changed = sqlx::query_scalar!(
                r#"SELECT EXTRACT(EPOCH FROM changed_at)::bigint AS "changed_at!"
                   FROM phishing_domains WHERE seq = $1"#,
                to_i64(since)?
            )
            .fetch_optional(&self.pool)
            .await?;
            if changed.is_none_or(|changed| changed < oldest) {
                return Ok(None);
            }
        }

        let fetch = to_i64(u64::try_from(limit).map_err(|_| StoreError::OutOfRange)? + 1)?;
        let rows = match since {
            Some(since) => {
                sqlx::query_as!(
                    Change,
                    r#"SELECT seq AS "seq!", list AS "list!", domain AS "domain!",
                              present AS "present!"
                       FROM (SELECT DISTINCT ON (list, domain) seq, list, domain, present
                             FROM phishing_domains
                             WHERE seq > $1
                             ORDER BY list, domain, seq DESC) latest
                       ORDER BY seq
                       LIMIT $2"#,
                    to_i64(since)?,
                    fetch
                )
                .fetch_all(&self.pool)
                .await?
            }
            None => {
                sqlx::query_as!(
                    Change,
                    r#"SELECT seq AS "seq!", list AS "list!", domain AS "domain!",
                              present AS "present!"
                       FROM (SELECT DISTINCT ON (list, domain) seq, list, domain, present
                             FROM phishing_domains
                             ORDER BY list, domain, seq DESC) latest
                       WHERE present
                       ORDER BY seq
                       LIMIT $1"#,
                    fetch
                )
                .fetch_all(&self.pool)
                .await?
            }
        };

        let has_more = rows.len() > limit;
        let mut page = PhishingChanges {
            next: since.unwrap_or(0),
            has_more,
            source_updated_at: to_u64(source_updated_at)?,
            ..PhishingChanges::default()
        };
        for change in rows.into_iter().take(limit) {
            page.next = to_u64(change.seq)?;
            let target = match (change.list.as_str(), change.present) {
                ("block", true) => &mut page.block_add,
                ("block", false) => &mut page.block_remove,
                ("allow", true) => &mut page.allow_add,
                ("allow", false) => &mut page.allow_remove,
                _ => return Err(StoreError::OutOfRange),
            };
            target.push(change.domain);
        }
        Ok(Some(page))
    }
}

/// Drops log rows past the retention that no current entry or live cursor needs.
pub(super) async fn prune(pool: &PgPool, now: u64) -> Result<(), StoreError> {
    sqlx::query!(
        r#"DELETE FROM phishing_domains d
           WHERE d.changed_at < to_timestamp($1::bigint::double precision)
             AND (NOT d.present
                  OR EXISTS (SELECT 1 FROM phishing_domains newer
                             WHERE newer.list = d.list AND newer.domain = d.domain
                               AND newer.seq > d.seq))"#,
        to_i64(now.saturating_sub(RETENTION_SECS))?
    )
    .execute(pool)
    .await?;
    Ok(())
}
