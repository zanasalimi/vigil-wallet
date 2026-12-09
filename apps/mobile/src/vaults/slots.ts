import type { WatchedVault } from '../alerts/types';
import type { ReaderPair } from '../rpc/access';
import { readBalance, readFees, type Reading } from '../rpc/crossCheck';
import type { FeeInputs } from '../rpc/crossCheck';
import { padVaults, secureRandom, shuffled } from './padding';
import { loadQueue, type QueueDeps, type QueueLoad } from './queue';
import { vaultReadSlots, type VaultRecord } from './types';

export interface SlotRead {
  record: VaultRecord;
  queue: QueueLoad;
  balance: Reading<bigint>;
  fees: Reading<FeeInputs>;
}

/** A record with only what reading a vault needs, for a vault this phone holds no record of. */
export function recordFor(vault: WatchedVault): VaultRecord {
  return {
    config: {
      chainId: vault.chainId,
      safe: vault.safe,
      delay: vault.delay,
      canceller: vault.safe,
      owner: vault.safe,
      guardian: vault.safe,
      cooldownSecs: 172_800,
      expirationSecs: 604_800,
    },
    guardianLabel: '',
    createdBlock: 0n,
    createdAtMs: 0,
    watchedAtMs: null,
    queuedHere: [],
    tested: true,
  };
}

/**
 * Reads the vault slots one after the other, in a random order, the same way for a real vault and
 * a pad vault, and returns only what the real ones answered. It settles once every slot has, so a
 * persona with no vault waits as long as one with four. The pad answers are dropped here.
 */
export async function readSlots(
  deps: QueueDeps,
  pair: ReaderPair,
  chainId: number,
  real: readonly VaultRecord[],
  random: () => number = secureRandom,
): Promise<SlotRead[]> {
  const own = real.map((record) => ({ record, real: true }));
  const pads = padVaults(chainId)
    .slice(0, Math.max(0, vaultReadSlots - own.length))
    .map((vault) => ({ record: recordFor(vault), real: false }));
  const answers: SlotRead[] = [];
  for (const slot of shuffled([...own, ...pads], random)) {
    const [queue, balance, fees] = await Promise.all([
      loadQueue(deps, slot.record),
      readBalance(pair, slot.record.config.guardian),
      readFees(pair),
    ]);
    if (slot.real) answers.push({ record: slot.record, queue, balance, fees });
  }
  return answers;
}
