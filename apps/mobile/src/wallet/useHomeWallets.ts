import { useCallback, useEffect, useMemo, useState } from 'react';

import type { WalletId, WalletsChanged } from '../../modules/signer';
import { useWallet } from './context';
import { useHomeSelectionFor, type HomeSelectionState } from './useHomeSelection';
import { useVaultEntries } from './useHomeSelection';
import { useWalletDiscovery } from './useWalletDiscovery';
import { signerSource, useWalletsFrom, type WalletsSource, type WalletsState } from './useWallets';
import type { VaultEntry } from './vaultEntries';

export interface HomeWallets {
  state: WalletsState;
  /** Wallets that became guardian accounts in the last change to the list. */
  dropped: WalletsChanged['dropped'];
  refresh: () => void;
  vaults: readonly VaultEntry[];
  selection: HomeSelectionState | null;
  /** Selects a wallet that was just added, as soon as the refreshed list shows it. */
  chooseWhenListed: (id: WalletId) => void;
}

/** Everything the Home pill and its menu need, from one read of the signer's wallet list. */
export function useHomeWalletsFor(source: WalletsSource): HomeWallets {
  const { persona } = useWallet();
  const { state, dropped, refresh } = useWalletsFrom(source);
  useWalletDiscovery(state.status === 'ready' && state.discoveryPending, source.discovery);
  const vaults = useVaultEntries();
  const refs = useMemo(() => vaults.map((entry) => entry.vault), [vaults]);
  const selection = useHomeSelectionFor(state, refs, persona);
  const [wanted, setWanted] = useState<WalletId | null>(null);

  const select = selection?.select;
  useEffect(() => {
    if (wanted === null || state.status !== 'ready' || select === undefined) return;
    if (state.wallets.some((wallet) => wallet.id === wanted)) {
      select({ kind: 'wallet', id: wanted });
      setWanted(null);
    }
  }, [wanted, state, select]);

  const chooseWhenListed = useCallback(
    (id: WalletId) => {
      setWanted(id);
      refresh();
    },
    [refresh],
  );
  return { state, dropped, refresh, vaults, selection, chooseWhenListed };
}

export function useHomeWallets(): HomeWallets {
  return useHomeWalletsFor(signerSource);
}
