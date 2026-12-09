import { zeroAddress } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { readDelayState } from '../vaults/chainRead';
import { vaultReadSlots } from '../vaults/types';
import { vaultChainId } from '../vaults/useVault';
import type { AlertDraft, WatchedVault } from './types';

/** The most waiting items one vault turns into alerts; the newest are the ones kept. */
export const maxRescanItems = 20;

export interface Rescan {
  drafts: AlertDraft[];
  /** Every vault was read from two agreeing sources, so nothing is left to look at later. */
  complete: boolean;
}

/**
 * Reads the Delay queue of each vault straight from the chain, for a persona whose cached
 * flags no longer reach back to what it last saw. The cache is a convenience a flood can
 * overrun; the chain is what actually holds the withdrawals, so a queued item is a Red alert
 * whether or not a flag for it survived. The key matches the one the core gives the flag, so
 * an alert that already exists is the same alert.
 *
 * Every persona reads the same number of Delay states, `vaultReadSlots`, however many vaults it
 * has: the missing ones are read from an address nobody owns and the answer is thrown away.
 * Otherwise the duress persona would go quiet exactly where the real one talks to its RPC
 * providers, and the number of reads would tell an observer how many vaults a persona holds.
 * The padding goes to the network vaults run on, where a real vault's reads go.
 */
export async function rescanVaults(input: {
  vaults: readonly WatchedVault[];
  chains: readonly SupportedChain[];
  access: ChainAccess;
}): Promise<Rescan> {
  const drafts: AlertDraft[] = [];
  let complete = true;
  const padChain = input.chains.find((item) => item.id === vaultChainId) ?? input.chains[0];
  const padPair = padChain === undefined ? null : input.access.signingPair(padChain);
  if (padPair !== null) {
    for (let read = input.vaults.length; read < vaultReadSlots; read += 1) {
      await readDelayState(padPair, zeroAddress);
    }
  }
  for (const vault of input.vaults) {
    const chain = input.chains.find((item) => item.id === vault.chainId);
    const pair = chain === undefined ? null : input.access.signingPair(chain);
    const state = pair === null ? null : await readDelayState(pair, vault.delay);
    if (state === null) {
      complete = false;
      continue;
    }
    const lowest =
      state.queueNonce - state.txNonce > BigInt(maxRescanItems)
        ? state.queueNonce - BigInt(maxRescanItems)
        : state.txNonce;
    for (let nonce = lowest; nonce < state.queueNonce; nonce += 1n) {
      drafts.push({
        key: ['vault_withdrawal_queued', vault.chainId, vault.safe.toLowerCase(), nonce].join('|'),
        kind: 'vault_withdrawal_queued',
        level: 'red',
        chainId: vault.chainId,
        address: vault.safe,
        role: 'vault',
        nonce: nonce.toString(),
        // No flag exists for an item found on the chain; the screens read the chain anyway.
        flagId: '0',
        blockNumber: 0n,
        facts: {},
        count: 1,
      });
    }
  }
  return { drafts, complete };
}
