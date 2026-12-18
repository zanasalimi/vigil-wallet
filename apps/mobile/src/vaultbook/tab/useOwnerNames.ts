import { useCallback } from 'react';

import { useVaultEntries } from '../../wallet/useHomeSelection';
import { useWallets } from '../../wallet/useWallets';

/** The name of the wallet that owns a vault, found from the vault's safe address; null when it is not known. */
export function useOwnerNames(): (safe: string) => string | null {
  const entries = useVaultEntries();
  const { state } = useWallets();
  return useCallback(
    (safe) => {
      if (state.status !== 'ready') return null;
      const owner = entries.find(
        (entry) => entry.vault.safe.toLowerCase() === safe.toLowerCase(),
      )?.owner;
      return state.wallets.find((wallet) => wallet.id === owner)?.name ?? null;
    },
    [entries, state],
  );
}
