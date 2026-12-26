import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { Address } from 'viem';

import { refreshBalances } from '../balances/refresh';
import type { SupportedChain } from '../chains/chains';
import { balanceKey } from '../store/persona';
import { useStore } from '../store/store';
import { useActiveChain, useEnabledChains, useSettings, useWallet } from '../wallet/context';
import { buildHome, type HomeModel } from './model';

/** A new block arrives every 12 s on Ethereum, so the active network is polled at that pace. */
export const activeRefreshMs = 12_000;
export const otherRefreshMs = 60_000;

export type HomeStatus = 'loading' | 'ready' | 'offline';

export interface HomeData {
  model: HomeModel;
  status: HomeStatus;
  refreshing: boolean;
  refresh: () => Promise<void>;
}

// Home and Send both mount this hook. They share when each network was last read, so a second
// screen on top of the first adds a view of the same balances, not a second polling loop.
const lastRuns = new WeakMap<object, Map<string, number>>();

const runKey = (chainId: number, account: Address): string =>
  `${String(chainId)}|${account.toLowerCase()}`;

function lastRunsOf(wallet: object): Map<string, number> {
  const existing = lastRuns.get(wallet);
  if (existing !== undefined) return existing;
  const created = new Map<string, number>();
  lastRuns.set(wallet, created);
  return created;
}

export function useHomeData(account: Address): HomeData {
  const wallet = useWallet();
  const settings = useSettings();
  const chains = useEnabledChains();
  const active = useActiveChain();
  const persona = useStore(wallet.persona, (value) => value);
  const prices = useStore(wallet.prices, (value) => value);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const [unreachable, setUnreachable] = useState<readonly number[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const lastRun = lastRunsOf(wallet);
  const unreachableRef = useRef(new Set<number>());
  const deviceOnline = useRef(true);
  const personaRef = useRef(persona);
  personaRef.current = persona;

  const run = useCallback(
    async (chain: SupportedChain) => {
      lastRun.set(runKey(chain.id, account), wallet.nowMs());
      const result = await refreshBalances({
        access: wallet.access,
        chain,
        account,
        discovered: personaRef.current.discovered,
        nowMs: wallet.nowMs(),
      });
      if (result.ok) {
        unreachableRef.current.delete(chain.id);
        wallet.persona.set((data) => ({
          ...data,
          balances: { ...data.balances, [balanceKey(chain.id, account)]: result.snapshot },
        }));
      } else {
        unreachableRef.current.add(chain.id);
      }
      setUnreachable([...unreachableRef.current]);
    },
    [account, lastRun, wallet],
  );

  // A phone that reports no connection is offline at once; waiting for every read to time out
  // would leave the screen looking live for the length of the slowest request.
  const publishConnectivity = useCallback(() => {
    wallet.connectivity.set({
      offline:
        !deviceOnline.current || chains.every((chain) => unreachableRef.current.has(chain.id)),
    });
  }, [chains, wallet.connectivity]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all(chains.map((chain) => run(chain)));
    publishConnectivity();
    setRefreshing(false);
  }, [chains, publishConnectivity, run]);

  useEffect(() => {
    return wallet.device.subscribe((online) => {
      const returned = online && !deviceOnline.current;
      deviceOnline.current = online;
      publishConnectivity();
      if (returned) void refresh();
    });
  }, [publishConnectivity, refresh, wallet.device]);

  useEffect(() => {
    let live = AppState.currentState !== 'background';
    const tick = () => {
      if (!live) return;
      const now = wallet.nowMs();
      const due = chains.filter(
        (chain) =>
          now - (lastRun.get(runKey(chain.id, account)) ?? -Infinity) >=
          (chain.id === active.id ? activeRefreshMs : otherRefreshMs),
      );
      if (due.length === 0) return;
      void Promise.all(due.map((chain) => run(chain))).then(() => {
        publishConnectivity();
      });
    };
    tick();
    const timer = setInterval(tick, activeRefreshMs);
    const subscription = AppState.addEventListener('change', (state) => {
      live = state === 'active';
      if (live) tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [account, active.id, chains, lastRun, publishConnectivity, run, wallet]);

  const snapshots = Object.fromEntries(
    chains.map((chain) => [String(chain.id), persona.balances[balanceKey(chain.id, account)]]),
  );
  const model = buildHome({
    mode: settings.mode,
    chains,
    activeChainId: active.id,
    snapshots,
    discovered: persona.discovered,
    choices: persona.tokenChoices,
    prices,
    nowMs: wallet.nowMs(),
    unreachable,
  });

  const status: HomeStatus = offline ? 'offline' : model.loaded ? 'ready' : 'loading';
  return { model, status, refreshing, refresh };
}
