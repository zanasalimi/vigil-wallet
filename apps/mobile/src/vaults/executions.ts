import { decodeFunctionData, parseAbi, type Hex } from 'viem';

import type { ReaderPair } from '../rpc/access';
import type { ModuleExecutionLog, TransactionCall } from '../rpc/reader';
import { agreed, logChunkBlocks, maxLogChunks } from './chainRead';
import type { VaultCore } from './core';
import type { VaultRecord } from './types';

/**
 * What became of an item the Delay no longer holds. The Delay keeps no record of either end, so
 * this is worked out from the Safe's own log of module executions. `unknown` is the answer
 * whenever the chain data does not settle it, and it is never shown as executed.
 */
const executeAbi = parseAbi([
  'function executeNextTx(address to, uint256 value, bytes data, uint8 operation)',
]);

export type Closure = 'executed' | 'cancelled' | 'unknown';

export interface ClosedSlot {
  nonce: bigint;
  txHash: Hex;
}

export interface ClosureDeps {
  pair: ReaderPair;
  core: Pick<VaultCore, 'itemHash'>;
}

const everyone = (slots: readonly ClosedSlot[], closure: Closure): Map<bigint, Closure> =>
  new Map(slots.map((slot) => [slot.nonce, closure]));

const key = (hash: string): string => hash.toLowerCase();

/**
 * Matches the call each execution ran to the closed items that carry the same call. A group of
 * identical items is settled only when the executions say all of it ran or none of it did.
 */
export function settleByHash(
  slots: readonly ClosedSlot[],
  executed: readonly Hex[],
): Map<bigint, Closure> {
  const ran = new Map<string, number>();
  for (const hash of executed) ran.set(key(hash), (ran.get(key(hash)) ?? 0) + 1);
  const held = new Map<string, number>();
  for (const slot of slots) held.set(key(slot.txHash), (held.get(key(slot.txHash)) ?? 0) + 1);
  return new Map(
    slots.map((slot) => {
      const count = ran.get(key(slot.txHash)) ?? 0;
      const total = held.get(key(slot.txHash)) ?? 0;
      return [slot.nonce, count === 0 ? 'cancelled' : count === total ? 'executed' : 'unknown'];
    }),
  );
}

/** The Safe's execution logs for the Delay from the vault's creation to the head, or null if the range is too long to cover. */
async function readExecutionLogs(
  reader: ReaderPair[number],
  record: VaultRecord,
  headBlock: bigint,
): Promise<ModuleExecutionLog[] | null> {
  const found: ModuleExecutionLog[] = [];
  let from = record.createdBlock;
  for (let chunk = 0; from <= headBlock; chunk += 1) {
    if (chunk === maxLogChunks) return null;
    const to = from + logChunkBlocks - 1n > headBlock ? headBlock : from + logChunkBlocks - 1n;
    found.push(
      ...(await reader.moduleExecutions(record.config.safe, record.config.delay, from, to)),
    );
    from = to + 1n;
  }
  return found;
}

const logKey = (log: ModuleExecutionLog): string =>
  `${log.transactionHash.toLowerCase()}:${String(log.logIndex)}`;

/** The item hash an execution transaction ran, or null when it was not a plain call to the Delay. */
function executedHash(
  deps: ClosureDeps,
  record: VaultRecord,
  call: TransactionCall | null,
): Hex | null {
  if (call === null) return null;
  if (call.to?.toLowerCase() !== record.config.delay.toLowerCase()) return null;
  try {
    const decoded = decodeFunctionData({ abi: executeAbi, data: call.input });
    const [to, value, data, operation] = decoded.args;
    if (operation !== 0 && operation !== 1) return null;
    return deps.core.itemHash({ to, value, data, operation });
  } catch {
    return null;
  }
}

/**
 * For items below the Delay's `txNonce`: each one ran or was skipped, and every run is one
 * `ExecutionFromModuleSuccess` the Safe logged for the Delay. When the number of those logs
 * is zero or equals `txNonce` the answer needs no more. Otherwise the transactions that ran
 * are read and matched to the items by the call they carried. Both sources must agree on
 * every read, and anything that does not add up is `unknown`.
 */
export async function readClosures(
  deps: ClosureDeps,
  record: VaultRecord,
  headBlock: bigint,
  txNonce: bigint,
  slots: readonly ClosedSlot[],
): Promise<Map<bigint, Closure>> {
  const logs = await agreed(
    deps.pair,
    async (reader) => {
      const read = await readExecutionLogs(reader, record, headBlock);
      return read === null ? null : read.map(logKey).join(',');
    },
    (a, b) => a === b,
  );
  if (logs === null) return everyone(slots, 'unknown');
  const count = logs === '' ? 0n : BigInt(logs.split(',').length);
  if (count > txNonce) return everyone(slots, 'unknown');
  if (count === 0n) return everyone(slots, 'cancelled');
  if (count === txNonce) return everyone(slots, 'executed');

  const transactions = [...new Set(logs.split(',').map((entry) => entry.split(':')[0] as Hex))];
  // A transaction that logged more than once ran more than one call, which one plain call cannot.
  if (transactions.length !== logs.split(',').length) return everyone(slots, 'unknown');
  const calls = await agreed(
    deps.pair,
    async (reader) =>
      JSON.stringify(await Promise.all(transactions.map((hash) => reader.transactionCall(hash)))),
    (a, b) => a === b,
  );
  if (calls === null) return everyone(slots, 'unknown');
  const hashes: (Hex | null)[] = (JSON.parse(calls) as (TransactionCall | null)[]).map((call) =>
    executedHash(deps, record, call),
  );
  const known = hashes.filter((hash): hash is Hex => hash !== null);
  return known.length === hashes.length ? settleByHash(slots, known) : everyone(slots, 'unknown');
}
