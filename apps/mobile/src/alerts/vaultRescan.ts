import { chainById, type SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { readDelayState } from '../vaults/chainRead';
import { shuffled, type VaultSlot } from '../vaults/padding';
import type { AlertDraft } from './types';

/** The most waiting items one vault turns into alerts; the newest are the ones kept. */
export const maxRescanItems = 20;

export interface Rescan {
  drafts: AlertDraft[];
  /** Every vault was read from two agreeing sources, so nothing is left to look at later. */
  complete: boolean;
  /** Each real vault's `txNonce`, read from two agreeing sources: what a stop really took out. */
  counters: { chainId: number; address: string; txNonce: bigint }[];
}

/**
 * Reads the Delay queue of each vault straight from the chain, for a persona whose cached
 * flags no longer reach back to what it last saw. The cache is a convenience a flood can
 * overrun; the chain is what actually holds the withdrawals, so a queued item is a Red alert
 * whether or not a flag for it survived. The key matches the one the core gives the flag, so
 * an alert that already exists is the same alert.
 *
 * Every persona reads all of its vault slots, in a random order, through this one loop: the
 * missing vaults are Vigil's pad vaults, which answer like any vault, and what they answer is
 * dropped. The number and shape of the reads do not tell a persona with vaults from one without.
 */
export async function rescanVaults(input: {
  slots: readonly VaultSlot[];
  chains: readonly SupportedChain[];
  access: ChainAccess;
  random?: () => number;
  /** Pause between reads of a Delay the two nodes disagree on; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
}): Promise<Rescan> {
  const drafts: AlertDraft[] = [];
  const counters: Rescan['counters'] = [];
  let complete = true;
  for (const slot of shuffled(input.slots, input.random)) {
    const { vault } = slot;
    // A pad vault is read wherever vaults run, even in a mode that does not list that network.
    const chain =
      input.chains.find((item) => item.id === vault.chainId) ??
      (slot.real ? undefined : chainById(vault.chainId));
    const pair = chain === undefined ? null : input.access.signingPair(chain, 'background');
    const state = pair === null ? null : await readDelayState(pair, vault.delay, input.sleep);
    if (!slot.real) continue;
    if (state === null) {
      complete = false;
      continue;
    }
    counters.push({ chainId: vault.chainId, address: vault.safe, txNonce: state.txNonce });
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
  return { drafts, complete, counters };
}
