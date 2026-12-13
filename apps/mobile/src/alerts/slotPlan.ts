import type { VaultWatchInput, WriteResult } from '../push/registration';
import { renewVaultWatches, watchKey } from '../push/schedule';
import { shuffled, vaultSlots } from '../vaults/padding';
import type { VaultRecord } from '../vaults/types';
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
  /** The block a vault first had code in, or null when it cannot be found yet. */
  findBlock: (vault: WatchedVault) => Promise<bigint | null>;
  rescan: () => Promise<void>;
  prefetch: () => Promise<void>;
}

/**
 * What every persona does at the same point after unlock, in the same order: renew the vault
 * slots that are due, find the creation block of every slot that has none stored, read the vaults' queues from the chain, then read what the Vault tab shows.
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
  const found: VaultWatchState[] = [];
  for (const slot of slots) {
    const key = watchKey(slot.vault);
    const entry = watches.find((candidate) => candidate.key === key);
    if (entry === undefined) continue;
    // Real and pad slots alike search once and keep the answer in the same place, the same size.
    if (storedBlock(entry.creationBlock) > 0n) {
      found.push(entry);
      continue;
    }
    const block = await deps.findBlock(slot.vault);
    found.push({ ...entry, creationBlock: (block ?? 0n).toString() });
  }
  await deps.rescan();
  await deps.prefetch();
  return watches.map((entry) => found.find((item) => item.key === entry.key) ?? entry);
}

/**
 * Gives each vault record whose creation block is unknown the one its slot found. The block is
 * often found before the record exists, as on a guardian that joins before the vault is mined,
 * so this runs on every plan, not only when the watches change. Returns `records` itself when
 * nothing changes.
 */
export function withCreationBlocks(
  records: readonly VaultRecord[],
  watches: readonly VaultWatchState[],
): readonly VaultRecord[] {
  const next = records.map((record) => {
    if (record.createdBlock !== 0n) return record;
    const found = watches.find((entry) => entry.key === watchKey(record.config));
    const block = storedBlock(found?.creationBlock);
    return block > 0n ? { ...record, createdBlock: block } : record;
  });
  return next.every((record, index) => record === records[index]) ? records : next;
}

/** A stored creation block, or 0, meaning unknown and searched again, for anything but a decimal above 0. */
function storedBlock(value: string | undefined): bigint {
  return value !== undefined && /^[1-9]\d*$/.test(value) ? BigInt(value) : 0n;
}
