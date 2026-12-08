//! Cached facts about contracts, shared by every caller. Rows hold public chain data and the
//! time they were read; none is tied to a user.

use alloy_primitives::Address;
use vigil_risk::facts::{HackFlag, HackFlagKind, HackFlagSeverity};

use super::{Store, StoreError, to_i64, to_u64};

/// How a contract's source was matched on Sourcify.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceMatch {
    Full,
    Partial,
    None,
}

impl SourceMatch {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Partial => "partial",
            Self::None => "none",
        }
    }

    fn parse(text: &str) -> Option<Self> {
        match text {
            "full" => Some(Self::Full),
            "partial" => Some(Self::Partial),
            "none" => Some(Self::None),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CachedRisk {
    pub first_seen_block: Option<u64>,
    pub source: Option<SourceMatch>,
    /// Unix seconds of the last source check.
    pub source_checked_at: u64,
}

impl Store {
    pub async fn contract_risk(
        &self,
        chain_id: u64,
        address: Address,
    ) -> Result<Option<CachedRisk>, StoreError> {
        let row = sqlx::query!(
            r#"SELECT first_seen_block, source_match,
                      EXTRACT(EPOCH FROM checked_at)::bigint AS "checked_at!"
               FROM contract_risk WHERE chain_id = $1 AND address = $2"#,
            to_i64(chain_id)?,
            address.as_slice()
        )
        .fetch_optional(&self.pool)
        .await?;
        row.map(|row| {
            Ok(CachedRisk {
                first_seen_block: row.first_seen_block.map(to_u64).transpose()?,
                source: row.source_match.as_deref().and_then(SourceMatch::parse),
                source_checked_at: to_u64(row.checked_at)?,
            })
        })
        .transpose()
    }

    /// Records what was read. A first-seen block, once known, never changes; a source answer
    /// replaces the old one and restarts its freshness clock, and a missing one leaves both.
    pub async fn save_contract_risk(
        &self,
        chain_id: u64,
        address: Address,
        first_seen_block: Option<u64>,
        source: Option<SourceMatch>,
        now: u64,
    ) -> Result<(), StoreError> {
        let first_seen = first_seen_block.map(to_i64).transpose()?;
        let verified = source.map(|source| source != SourceMatch::None);
        sqlx::query!(
            r#"INSERT INTO contract_risk
                   (chain_id, address, first_seen_block, source_verified, source_match, checked_at)
               VALUES ($1, $2, $3, $4, $5, to_timestamp($6::bigint::double precision))
               ON CONFLICT (chain_id, address) DO UPDATE SET
                   first_seen_block = COALESCE(contract_risk.first_seen_block,
                                               EXCLUDED.first_seen_block),
                   source_verified = COALESCE(EXCLUDED.source_verified,
                                              contract_risk.source_verified),
                   source_match = COALESCE(EXCLUDED.source_match, contract_risk.source_match),
                   checked_at = CASE WHEN EXCLUDED.source_match IS NULL
                                     THEN contract_risk.checked_at ELSE EXCLUDED.checked_at END"#,
            to_i64(chain_id)?,
            address.as_slice(),
            first_seen,
            verified,
            source.map(SourceMatch::as_str),
            to_i64(now)?
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The flags the watcher has published for one address.
    pub async fn flags_for(
        &self,
        chain_id: u64,
        address: Address,
    ) -> Result<Vec<HackFlag>, StoreError> {
        let rows = sqlx::query!(
            "SELECT kind, severity FROM flags WHERE chain_id = $1 AND address = $2",
            to_i64(chain_id)?,
            address.as_slice()
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                let kind = match row.kind.as_str() {
                    "proxy_upgrade" => HackFlagKind::ProxyUpgrade,
                    "ownership_change" => HackFlagKind::OwnershipChange,
                    "transfer_burst" => HackFlagKind::TransferBurst,
                    "hacked_list" => HackFlagKind::HackedList,
                    // Vault kinds describe a vault, not a spender's trustworthiness.
                    _ => return None,
                };
                let severity = match row.severity.as_str() {
                    "red" => HackFlagSeverity::Red,
                    _ => HackFlagSeverity::Caution,
                };
                Some(HackFlag { kind, severity })
            })
            .collect())
    }
}
