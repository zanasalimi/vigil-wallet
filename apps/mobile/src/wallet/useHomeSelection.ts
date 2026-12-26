import { useCallback, useEffect, useMemo } from 'react';

import type { Wallet } from '../../modules/signer';
import { useStore, type Store } from '../store/store';
import { setWalletSelection, type PersonaData } from '../store/persona';
import { useWallet } from './context';
import {
  resolveSelection,
  type HomeSelection,
  type VaultKeyRef,
  type WalletSelectionData,
} from './selection';
import { vaultEntriesOf } from './vaultEntries';
import { useWallets, type WalletsState } from './useWallets';

export interface HomeSelectionState {
  selection: HomeSelection;
  /** What Send, Receive, Token, Activity, Approvals and Settings act on. */
  lastWallet: Wallet;
  /** The fee payer and default signer. */
  lastSigning: Wallet;
  /** Only the Home pill calls this: nothing else may switch the wallet. */
  select: (next: HomeSelection) => void;
}

const sameVault = (a: VaultKeyRef, b: VaultKeyRef): boolean =>
  a.chainId === b.chainId && a.safe.toLowerCase() === b.safe.toLowerCase();

function walletsOf(state: WalletsState): readonly Wallet[] {
  if (state.status === 'ready') return state.wallets;
  if (state.status === 'unreadable') return [state.first];
  return [];
}

/** The selection for given wallets, vaults and persona store. Null until the wallets are known. */
export function useHomeSelectionFor(
  state: WalletsState,
  vaults: readonly VaultKeyRef[],
  persona: Store<PersonaData>,
): HomeSelectionState | null {
  const stored = useStore(persona, (data) => data.walletSelection);
  const wallets = walletsOf(state);
  const known = state.status === 'ready' || state.status === 'unreadable';
  const resolved = useMemo(
    () => (known ? resolveSelection(stored, wallets, vaults) : null),
    [known, stored, state, vaults],
  );

  const data: WalletSelectionData | null =
    resolved === null
      ? null
      : {
          selection: resolved.selection,
          lastWallet: resolved.lastWallet.id,
          lastSigning: resolved.lastSigning.id,
        };
  const dataKey = data === null ? '' : JSON.stringify(data);
  const storedKey = stored === null ? '' : JSON.stringify(stored);
  // A choice that fell back is stored, so the next start does not have to fall back again.
  useEffect(() => {
    if (data !== null && dataKey !== storedKey) {
      persona.set(setWalletSelection(persona.get(), data));
    }
  }, [dataKey, storedKey, persona]);

  const select = useCallback(
    (next: HomeSelection) => {
      if (resolved === null) return;
      const exists =
        next.kind === 'wallet'
          ? wallets.some((wallet) => wallet.id === next.id)
          : vaults.some((vault) => sameVault(vault, next.vault));
      if (!exists) return;
      const chosen =
        next.kind === 'wallet' ? wallets.find((wallet) => wallet.id === next.id) : undefined;
      persona.set(
        setWalletSelection(persona.get(), {
          selection: next,
          lastWallet: chosen?.id ?? resolved.lastWallet.id,
          lastSigning: chosen?.canSign === true ? chosen.id : resolved.lastSigning.id,
        }),
      );
    },
    [resolved, state, vaults, persona],
  );

  if (resolved === null) return null;
  return {
    selection: resolved.selection,
    lastWallet: resolved.lastWallet,
    lastSigning: resolved.lastSigning,
    select,
  };
}

/** The vaults this persona owns, as the Home menu lists them, read from the signer's book. */
export function useVaultEntries() {
  const { book } = useWallet();
  const state = useStore(book.store, (value) => value.book);
  return useMemo(() => vaultEntriesOf(state), [state]);
}

export function useHomeSelection(): HomeSelectionState | null {
  const { persona } = useWallet();
  const { state } = useWallets();
  const entries = useVaultEntries();
  const vaults = useMemo(() => entries.map((entry) => entry.vault), [entries]);
  return useHomeSelectionFor(state, vaults, persona);
}
