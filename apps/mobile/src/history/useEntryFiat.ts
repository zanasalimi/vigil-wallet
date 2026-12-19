import { useCallback } from 'react';

import { useStore } from '../store/store';
import { useSettings, useWallet } from '../wallet/context';
import type { HistoryEntry } from './build';
import { entryFeeFiat, entryFiat } from './rows';

/** The dollar value of a row's amount, from the cached prices and the network mode the user is in. */
export function useEntryFiat(): (entry: HistoryEntry) => string | null {
  const wallet = useWallet();
  const { mode } = useSettings();
  const prices = useStore(wallet.prices, (value) => value);
  return useCallback(
    (entry) => entryFiat(entry, prices, mode, wallet.nowMs()),
    [prices, mode, wallet],
  );
}

/** The dollar cost of a settled transaction's network fee, on the same prices and mode. */
export function useEntryFeeFiat(): (entry: HistoryEntry) => string | null {
  const wallet = useWallet();
  const { mode } = useSettings();
  const prices = useStore(wallet.prices, (value) => value);
  return useCallback(
    (entry) => entryFeeFiat(entry, prices, mode, wallet.nowMs()),
    [prices, mode, wallet],
  );
}
