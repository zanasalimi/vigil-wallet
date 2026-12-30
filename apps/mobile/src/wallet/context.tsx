import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { useStore } from '../store/store';
import { activeChain, enabledChains, type WalletSettings } from './settings';
import type { WalletAccount, WalletServices } from './services';

const WalletContext = createContext<WalletServices | null>(null);

export function WalletProvider({
  services,
  children,
}: {
  services: WalletServices;
  children: ReactNode;
}) {
  return <WalletContext.Provider value={services}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletServices {
  const services = useContext(WalletContext);
  if (services === null) throw new Error('WalletProvider is missing above this screen');
  return services;
}

export function useSettings(): WalletSettings {
  return useStore(useWallet().settings, (value) => value);
}

export function useActiveChain() {
  return activeChain(useSettings());
}

/** The same list until the settings change, so an effect that depends on it does not run every render. */
export function useEnabledChains() {
  const settings = useSettings();
  return useMemo(() => enabledChains(settings), [settings]);
}

export type AccountsState =
  | { status: 'loading' }
  | { status: 'ready'; accounts: readonly WalletAccount[]; active: WalletAccount }
  | { status: 'unavailable' };

/** The first wallet is "Main"; the others count up from 2, as the kit and the wallet rules say. */
export function defaultWalletName(index: number): string {
  return index === 0 ? 'Main' : `Wallet ${String(index + 1)}`;
}

/** Accounts come from the native signer; names are placeholders until the accounts slice stores them. */
export function useAccounts(): AccountsState {
  const { signer, persona } = useWallet();
  // The wallet that last signed is the one Send, Withdraw and every fee act for; the pill sets it.
  const lastSigning = useStore(persona, (data) => data.walletSelection?.lastSigning ?? null);
  const [state, setState] = useState<AccountsState>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    signer
      .accounts()
      .then((list) => {
        if (!active) return;
        const accounts = list.map((entry) => ({
          ...entry,
          name: entry.name,
        }));
        const chosen = accounts.find((entry) => entry.walletId === lastSigning) ?? accounts[0];
        setState(
          chosen === undefined
            ? { status: 'unavailable' }
            : { status: 'ready', accounts, active: chosen },
        );
      })
      .catch(() => {
        if (active) setState({ status: 'unavailable' });
      });
    return () => {
      active = false;
    };
  }, [signer, lastSigning]);
  return state;
}
