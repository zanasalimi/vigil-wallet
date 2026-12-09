import type { VaultWatchInput, WriteResult } from '../push/registration';
import { renewVaultWatches } from '../push/schedule';
import { shuffled, vaultSlots } from '../vaults/padding';
import type { VaultWatchState, WatchedVault } from './types';

export interface SlotPlanDeps {
  /** The vaults this persona holds or guards; the plan fills the rest of the slots itself. */
  vaults: readonly WatchedVault[];
  chainId: number;
  watches: readonly VaultWatchState[];
  watch: (vault: VaultWatchInput) => Promise<WriteResult>;
  nowMs: number;
  random: () => number;
  /** Shuffles the slots; injectable so a test can fix the order. */
  shuffle?: <T>(items: readonly T[]) => T[];
  rescan: () => Promise<void>;
  prefetch: () => Promise<void>;
}

/**
 * What every persona does at the same point after unlock, in the same order: renew the vault
 * slots that are due, read the vaults' queues from the chain, then read what the Vault tab shows.
 * Each step covers all the slots, so a persona with no vault runs the same requests as one with
 * four. Returns the watch list to store.
 */
export async function runVaultSlotPlan(deps: SlotPlanDeps): Promise<VaultWatchState[]> {
  const shuffle = deps.shuffle ?? shuffled;
  const slots = shuffle(vaultSlots(deps.vaults, deps.chainId));
  const watches = await renewVaultWatches({
    vaults: slots.map((slot) => slot.vault),
    watches: deps.watches,
    watch: deps.watch,
    nowMs: deps.nowMs,
    random: deps.random,
  });
  await deps.rescan();
  await deps.prefetch();
  return watches;
}
