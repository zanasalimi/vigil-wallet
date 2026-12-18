import { useEffect, useMemo } from 'react';

import { useStore } from '../store/store';
import { useEnabledChains, useSettings, useWallet } from '../wallet/context';
import { cacheVaultBalances } from '../wallet/vaultBalance';
import type { VaultEntry } from '../wallet/vaultEntries';
import { useVaultsSnapshot } from '../vaultbook/context';
import { useNowSeconds } from '../vaultbook/useNowSeconds';
import type { VaultSummary, VaultsSnapshot } from '../vaultbook/types';
import type { HomeBannerSpec } from './banners';
import type { HomeModel } from './model';
import type { HomeStatus } from './useHomeData';
import { vaultHomeModel, vaultNotices, vaultTileStates, type VaultTileStates } from './vaultHome';

export interface VaultHome {
  summary: VaultSummary | undefined;
  snapshot: VaultsSnapshot | null;
  model: HomeModel;
  status: HomeStatus;
  tiles: VaultTileStates | null;
  notices: readonly HomeBannerSpec[];
  nowSeconds: number;
  reload: () => void;
  /** The vault screens' own id for an entry, once a read has listed it. */
  idOf: (entry: VaultEntry) => string | undefined;
}

function sameVault(summary: VaultSummary, entry: VaultEntry): boolean {
  return (
    Number(summary.key.chainId) === entry.vault.chainId &&
    summary.key.safe.toLowerCase() === entry.vault.safe.toLowerCase()
  );
}

/**
 * What Home shows while a vault is picked: the vault's last read as a Home model, which tiles work and
 * which notices apply. The read is the one the vault screens already share, so Home asks for nothing new.
 * Every read of an owned vault is also kept in the balance cache, for the menu's totals.
 */
export function useVaultHome(entry: VaultEntry | undefined): VaultHome {
  const wallet = useWallet();
  const settings = useSettings();
  const chains = useEnabledChains();
  const prices = useStore(wallet.prices, (value) => value);
  const choices = useStore(wallet.persona, (data) => data.tokenChoices);
  const { state, reload } = useVaultsSnapshot();
  const snapshot =
    state.status === 'ready' ? state.snapshot : state.status === 'error' ? state.last : null;
  const nowSeconds = useNowSeconds(wallet.nowMs);

  const owned = snapshot?.owned;
  useEffect(() => {
    if (owned === undefined) return;
    wallet.persona.set((data) => cacheVaultBalances(data, owned));
  }, [owned, wallet.persona]);

  const summary = entry === undefined ? undefined : owned?.find((item) => sameVault(item, entry));
  const model = useMemo(
    () =>
      vaultHomeModel(
        { mode: settings.mode, chains, choices, prices, nowMs: wallet.nowMs() },
        summary,
      ),
    [settings.mode, chains, choices, prices, summary, wallet],
  );
  const offline = (snapshot?.offline ?? false) || state.status === 'error';
  const status: HomeStatus = offline ? 'offline' : model.loaded ? 'ready' : 'loading';
  const tiles = useMemo(
    () => (entry === undefined ? null : vaultTileStates({ entry, summary, offline })),
    [entry, summary, offline],
  );
  const notices = useMemo(
    () => (tiles === null ? [] : vaultNotices(summary, tiles, nowSeconds)),
    [summary, tiles, nowSeconds],
  );
  const idOf = (candidate: VaultEntry) => owned?.find((item) => sameVault(item, candidate))?.id;
  return { summary, snapshot, model, status, tiles, notices, nowSeconds, reload, idOf };
}
