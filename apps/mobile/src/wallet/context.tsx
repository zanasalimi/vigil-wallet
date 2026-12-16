import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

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

export function useEnabledChains() {
  return enabledChains(useSettings());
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
  const { signer } = useWallet();
  const [state, setState] = useState<AccountsState>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    signer
      .accounts()
      .then((list) => {
        if (!active) return;
        const accounts = list.map((entry, at) => ({
          ...entry,
          name:
            entry.signer.kind === 'derived'
              ? defaultWalletName(entry.signer.index)
              : `Imported ${String(at + 1)}`,
        }));
        const first = accounts[0];
        setState(
          first === undefined
            ? { status: 'unavailable' }
            : { status: 'ready', accounts, active: first },
        );
      })
      .catch(() => {
        if (active) setState({ status: 'unavailable' });
      });
    return () => {
      active = false;
    };
  }, [signer]);
  return state;
}
