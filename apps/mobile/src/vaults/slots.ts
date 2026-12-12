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

/** The phone's own record of a vault when it keeps one, which knows the block the vault began in. */
export function storedOrRecordFor(
  stored: readonly VaultRecord[],
  vault: WatchedVault,
): VaultRecord {
  const own = stored.find(
    (record) =>
      record.config.chainId === vault.chainId &&
      record.config.safe.toLowerCase() === vault.safe.toLowerCase(),
  );
  return own ?? recordFor(vault);
}

/**
 * Reads a vault's queue, the guardian's balance and the fees for every vault slot, in a random order, the same way for a real vault and
 * a pad vault, and returns only what the real ones answered. It settles once every slot has, so a
 * persona with no vault waits as long as one with four. The pad answers are dropped here.
 */
export async function readSlots(
  deps: QueueDeps,
  pair: ReaderPair,
  chainId: number,
  real: readonly VaultRecord[],
  random: () => number = secureRandom,
  onReal?: (read: SlotRead) => void,
  onWaiting?: (record: VaultRecord, load: QueueLoad) => void,
): Promise<SlotRead[]> {
  const reads = await readEachSlot(
    chainId,
    real,
    async (record) => {
      // Only an own vault hands over its waiting items early; the requests are the same for all.
      const waiting =
        onWaiting !== undefined && real.includes(record)
          ? (load: QueueLoad) => {
              onWaiting(record, load);
            }
          : undefined;
      const [queue, balance, fees] = await Promise.all([
        loadQueue(deps, record, waiting),
        readBalance(pair, record.config.guardian),
        readFees(pair),
      ]);
      return { record, queue, balance, fees };
    },
    random,
    onReal,
  );
  return reads;
}

/**
 * The loop every screen reads its vaults with: all the slots one after the other in a random
 * order, the same `read` for a real vault and a pad vault, and only the real answers returned.
 * `onReal` hands each real answer over the moment it arrives, so a screen can show it while the
 * pads after it are still read; what goes out on the network is the same either way.
 */
export async function readEachSlot<T>(
  chainId: number,
  real: readonly VaultRecord[],
  read: (record: VaultRecord) => Promise<T>,
  random: () => number = secureRandom,
  onReal?: (answer: T) => void,
): Promise<T[]> {
  const own = real.map((record) => ({ record, real: true }));
  const pads = padVaults(chainId)
    .slice(0, Math.max(0, vaultReadSlots - own.length))
    .map((vault) => ({ record: recordFor(vault), real: false }));
  const answers: T[] = [];
  for (const slot of shuffled([...own, ...pads], random)) {
    const answer = await read(slot.record);
    if (slot.real) {
      answers.push(answer);
      onReal?.(answer);
    }
  }
  return answers;
}
