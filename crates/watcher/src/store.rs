use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::{Mutex, MutexGuard, PoisonError};

use crate::error::StoreError;
use crate::types::{ChainId, Cursor, DedupKey, Flag, NewFlag, VaultWatch};

/// Storage the watcher needs. The API crate implements it over Postgres.
///
/// Flags are append-only. `append_flags` assigns strictly increasing ids, skips flags whose
/// `dedup_key` is already stored, and returns only the flags it inserted.
pub trait FlagStore: Send + Sync {
    fn append_flags(
        &self,
        flags: Vec<NewFlag>,
        published_at: u64,
    ) -> impl Future<Output = Result<Vec<Flag>, StoreError>> + Send;

    /// Flags with `id > since`, oldest first, at most `limit`.
    fn flags_since(
        &self,
        since: u64,
        limit: usize,
    ) -> impl Future<Output = Result<Vec<Flag>, StoreError>> + Send;

    fn cursor(
        &self,
        chain_id: ChainId,
    ) -> impl Future<Output = Result<Option<Cursor>, StoreError>> + Send;

    fn save_cursor(
        &self,
        chain_id: ChainId,
        cursor: Cursor,
    ) -> impl Future<Output = Result<(), StoreError>> + Send;

    /// Watch entries on `chain_id` that have not expired at `now` (unix seconds).
    fn active_vaults(
        &self,
        chain_id: ChainId,
        now: u64,
    ) -> impl Future<Output = Result<Vec<VaultWatch>, StoreError>> + Send;
}

#[derive(Debug, Default)]
struct State {
    flags: Vec<Flag>,
    keys: HashSet<DedupKey>,
    cursors: HashMap<ChainId, Cursor>,
    vaults: Vec<VaultWatch>,
}

/// In-memory store for tests and fixture mode.
#[derive(Debug, Default)]
pub struct MemoryStore {
    state: Mutex<State>,
}

impl MemoryStore {
    pub fn new() -> Self {
        Self::default()
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn watch_vault(&self, watch: VaultWatch) {
        self.state().vaults.push(watch);
    }
}

impl FlagStore for MemoryStore {
    async fn append_flags(
        &self,
        flags: Vec<NewFlag>,
        published_at: u64,
    ) -> Result<Vec<Flag>, StoreError> {
        let mut state = self.state();
        let mut inserted = Vec::new();
        for new in flags {
            if !state.keys.insert(new.dedup_key()) {
                continue;
            }
            let id = u64::try_from(state.flags.len()).map_err(|_| StoreError::Unavailable)? + 1;
            let flag = Flag {
                id,
                severity: new.severity(),
                flag: new,
                published_at,
            };
            state.flags.push(flag.clone());
            inserted.push(flag);
        }
        Ok(inserted)
    }

    async fn flags_since(&self, since: u64, limit: usize) -> Result<Vec<Flag>, StoreError> {
        Ok(self
            .state()
            .flags
            .iter()
            .filter(|f| f.id > since)
            .take(limit)
            .cloned()
            .collect())
    }

    async fn cursor(&self, chain_id: ChainId) -> Result<Option<Cursor>, StoreError> {
        Ok(self.state().cursors.get(&chain_id).copied())
    }

    async fn save_cursor(&self, chain_id: ChainId, cursor: Cursor) -> Result<(), StoreError> {
        self.state().cursors.insert(chain_id, cursor);
        Ok(())
    }

    async fn active_vaults(
        &self,
        chain_id: ChainId,
        now: u64,
    ) -> Result<Vec<VaultWatch>, StoreError> {
        Ok(self
            .state()
            .vaults
            .iter()
            .filter(|v| v.chain_id == chain_id && v.expires_at > now)
            .copied()
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use alloy_primitives::{Address, B256};

    use super::*;
    use crate::types::FlagKind;

    fn flag(address: u8, kind: FlagKind, log_index: u64) -> NewFlag {
        NewFlag {
            chain_id: 1,
            address: Address::repeat_byte(address),
            kind,
            block_number: 5,
            tx_hash: Some(B256::repeat_byte(1)),
            log_index: Some(log_index),
        }
    }

    #[tokio::test]
    async fn ids_increase_and_duplicates_are_skipped() {
        let store = MemoryStore::new();
        let first = store
            .append_flags(
                vec![
                    flag(1, FlagKind::ProxyUpgrade, 0),
                    flag(1, FlagKind::ProxyUpgrade, 0),
                ],
                10,
            )
            .await
            .unwrap();
        assert_eq!(first.iter().map(|f| f.id).collect::<Vec<_>>(), vec![1]);
        let second = store
            .append_flags(
                vec![
                    flag(1, FlagKind::ProxyUpgrade, 0),
                    flag(2, FlagKind::OwnershipChange, 1),
                ],
                20,
            )
            .await
            .unwrap();
        assert_eq!(second.iter().map(|f| f.id).collect::<Vec<_>>(), vec![2]);
        assert_eq!(second[0].published_at, 20);
    }

    #[tokio::test]
    async fn since_is_a_strict_cursor_with_a_limit() {
        let store = MemoryStore::new();
        let flags = (0..5).map(|i| flag(1, FlagKind::ProxyUpgrade, i)).collect();
        store.append_flags(flags, 1).await.unwrap();
        let page = store.flags_since(1, 2).await.unwrap();
        assert_eq!(page.iter().map(|f| f.id).collect::<Vec<_>>(), vec![2, 3]);
        assert!(store.flags_since(5, 10).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn expired_vaults_are_not_active() {
        let store = MemoryStore::new();
        let watch = |expires_at| VaultWatch {
            chain_id: 1,
            safe: Address::repeat_byte(1),
            delay_module: Address::repeat_byte(2),
            expires_at,
        };
        store.watch_vault(watch(100));
        store.watch_vault(watch(200));
        assert_eq!(store.active_vaults(1, 100).await.unwrap().len(), 1);
        assert!(store.active_vaults(2, 0).await.unwrap().is_empty());
    }
}
