import { useCallback, useEffect, useState } from 'react';

import {
  onWalletsChanged,
  wallets as readWallets,
  type Wallet,
  type WalletsChanged,
  type WalletsResult,
} from '../../modules/signer';
import { signerDiscovery, type DiscoverySource } from './useWalletDiscovery';

export type WalletsState =
  | { status: 'loading' }
  | { status: 'locked' }
  | {
      status: 'ready';
      wallets: readonly Wallet[];
      limit: number;
      keysExhausted: boolean;
      discoveryPending: boolean;
      backupStale: boolean;
      /** Imported keys the phone holds that the list does not show. */
      unlisted: number;
    }
  | { status: 'unreadable'; first: Wallet };

export interface WalletsSource {
  read(): Promise<WalletsResult>;
  subscribe(listener: (event: WalletsChanged) => void): () => void;
  /** Left out where there is no network to look for other wallets on. */
  discovery?: DiscoverySource;
}

export const signerSource: WalletsSource = {
  read: readWallets,
  subscribe: onWalletsChanged,
  discovery: signerDiscovery,
};

function stateOf(result: WalletsResult): WalletsState {
  if (result.status === 'ok') {
    const { wallets, limit, keysExhausted, discoveryPending, backupStale, unlisted } = result;
    return {
      status: 'ready',
      wallets,
      limit,
      keysExhausted,
      discoveryPending,
      backupStale,
      unlisted,
    };
  }
  return result;
}

/**
 * The wallets the signer lists, read again after every change it reports. `dropped` holds the
 * wallets that became guardian accounts in the last change, which the app says once. A signer
 * that cannot answer reads as locked: nothing is shown that it did not confirm.
 */
export function useWalletsFrom(source: WalletsSource): {
  state: WalletsState;
  dropped: WalletsChanged['dropped'];
  refresh: () => void;
} {
  const [state, setState] = useState<WalletsState>({ status: 'loading' });
  const [dropped, setDropped] = useState<WalletsChanged['dropped']>([]);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => {
    setTick((value) => value + 1);
  }, []);

  useEffect(() => {
    let live = true;
    // A signer that is not there throws on the call itself, not through the promise.
    Promise.resolve()
      .then(() => source.read())
      .then((result) => {
        if (live) setState(stateOf(result));
      })
      .catch(() => {
        if (live) setState({ status: 'locked' });
      });
    return () => {
      live = false;
    };
  }, [source, tick]);

  useEffect(() => {
    try {
      return source.subscribe((event) => {
        setDropped(event.dropped);
        setTick((value) => value + 1);
      });
    } catch {
      return undefined;
    }
  }, [source]);

  return { state, dropped, refresh };
}

export function useWallets(): ReturnType<typeof useWalletsFrom> {
  return useWalletsFrom(signerSource);
}
