import { useCallback } from 'react';

import { balanceKey } from '../store/persona';
import { useStore } from '../store/store';
import type { Wallet } from '../../modules/signer';
import { useActiveChain, useEnabledChains, useSettings, useWallet } from './context';
import type { AmountView } from './menuRows';
import type { VaultEntry } from './vaultEntries';
import { walletAmount } from './walletAmount';

/**
 * A row's total, from the balances and prices this phone already holds. It never asks the network: the
 * selected wallet is refreshed by Home, and the others show what was read last, with its age.
 */
export function useWalletAmounts(): (entry: Wallet | VaultEntry) => AmountView {
  const wallet = useWallet();
  const settings = useSettings();
  const chains = useEnabledChains();
  const active = useActiveChain();
  const persona = useStore(wallet.persona, (value) => value);
  const prices = useStore(wallet.prices, (value) => value);
  const nowMs = wallet.nowMs();
  return useCallback(
    (entry) => {
      if (!('canSign' in entry)) {
        // A vault lives on one network, and its last read is cached under its own address.
        const chain = chains.find((candidate) => candidate.id === entry.vault.chainId);
        if (chain === undefined) return { kind: 'none' };
        return walletAmount({
          mode: settings.mode,
          chains: [chain],
          activeChainId: chain.id,
          snapshots: {
            [String(chain.id)]: persona.balances[balanceKey(chain.id, entry.vault.safe)],
          },
          discovered: [],
          choices: persona.tokenChoices,
          prices,
          nowMs,
          unreachable: [],
        });
      }
      return walletAmount({
        mode: settings.mode,
        chains,
        activeChainId: active.id,
        snapshots: Object.fromEntries(
          chains.map((chain) => [
            String(chain.id),
            persona.balances[balanceKey(chain.id, entry.address)],
          ]),
        ),
        discovered: persona.discovered,
        choices: persona.tokenChoices,
        prices,
        nowMs,
        unreachable: [],
      });
    },
    [settings.mode, chains, active.id, persona, prices, nowMs],
  );
}
