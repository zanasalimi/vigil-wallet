import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { Address } from 'viem';

import {
  discoverWallets,
  walletDiscoveryAddresses,
  type DiscoverWalletsResult,
} from '../../modules/signer';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { setRestoreNote } from '../store/persona';
import { addressUsed, onFreshPairs } from '../vaultbook/chain';
import { useEnabledChains, useWallet } from './context';

export interface DiscoverySource {
  /** The addresses to look at while discovery is pending, else null. */
  addresses: () => Promise<string[] | null>;
  /** The signer refuses answers for addresses that are not the open persona's. */
  discover: (addresses: string[], activity: boolean[]) => Promise<DiscoverWalletsResult>;
}

export const signerDiscovery: DiscoverySource = {
  addresses: walletDiscoveryAddresses,
  discover: discoverWallets,
};

/**
 * Whether each address has sent a transaction or holds a balance on any of `chains`, or null when
 * one could not be read. Every address is read on every chain even once the answer is known, so
 * the requests do not depend on what a persona holds.
 */
async function activityOf(
  access: ChainAccess,
  chains: readonly SupportedChain[],
  addresses: readonly string[],
): Promise<boolean[] | null> {
  const perChain = await Promise.all(
    chains.map(async (chain) => {
      const used: boolean[] = [];
      for (const address of addresses) {
        const answer = await onFreshPairs(
          () => access.signingPair(chain, 'background'),
          (pair) => addressUsed(pair, address as Address),
        );
        if (answer === null) return null;
        used.push(answer);
      }
      return used;
    }),
  );
  if (perChain.some((used) => used === null)) return null;
  return addresses.map((_, at) => perChain.some((used) => used?.[at] === true));
}

/**
 * Lists the other wallets of the recovery phrase, once, while the signer says it is pending. It
 * is pending only for the persona a phone was set up or restored with. A failed read leaves
 * discovery pending, and it runs again when the phone reconnects or the app returns to the front.
 */
export function useWalletDiscovery(pending: boolean, source: DiscoverySource | undefined): void {
  const wallet = useWallet();
  const chains = useEnabledChains();
  const chainsRef = useRef(chains);
  chainsRef.current = chains;

  useEffect(() => {
    if (!pending || source === undefined) return;
    let mounted = true;
    // A call, so the compiler does not assume the answer stays the same across an await.
    const gone = () => !mounted;
    let online = true;
    let running = false;

    const look = async () => {
      const addresses = await source.addresses();
      if (addresses === null || gone()) return;
      const activity = await activityOf(wallet.access, chainsRef.current, addresses);
      if (activity === null || gone()) return;
      const result = await source.discover(addresses, activity);
      if (!gone() && result.status === 'done' && result.added.length > 0) {
        wallet.persona.set((data) => setRestoreNote(data, 'pending'));
      }
    };
    const run = () => {
      if (running) return;
      running = true;
      // A signer that cannot answer leaves discovery pending for the next try.
      void look()
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
    };

    run();
    const unsubscribe = wallet.device.subscribe((next) => {
      const returned = next && !online;
      online = next;
      if (returned) run();
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    return () => {
      mounted = false;
      unsubscribe();
      appState.remove();
    };
  }, [pending, source, wallet]);
}
