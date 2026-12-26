import {
  decodeAbiParameters,
  decodeFunctionResult,
  encodeFunctionData,
  hexToBytes,
  type Address,
  type Hex,
} from 'viem';

import type { ReaderPair } from '../rpc/access';
import { blockTimestampCall, readTogether } from '../rpc/multicall';
import type { ReadCall, VaultCore, VaultCheck } from './core';
import { delayAbi } from './delayAbi';
import { safeAbi } from './safeAbi';
import type { DelayState, VaultConfig } from './types';

/** How far one log request reaches, and how many of them a scan may make before it gives up. */
const logChunkBlocks = 10_000n;
export const maxLogChunks = 400;

/**
 * The log ranges from `from` to `to`, in chain order. They are asked for together: each reader
 * holds back what is over its own limit, so a long history costs rounds, not one request each.
 */
export function logChunks(from: bigint, to: bigint): [bigint, bigint][] {
  const chunks: [bigint, bigint][] = [];
  for (let start = from; start <= to; start += logChunkBlocks) {
    const end = start + logChunkBlocks - 1n;
    chunks.push([start, end > to ? to : end]);
  }
  return chunks;
}
const stateRetries = 3;

/** Runs one read on both sources and keeps the answer only when they agree exactly. */
async function bothRead<T>(
  pair: ReaderPair,
  read: (reader: ReaderPair[number]) => Promise<T>,
): Promise<[T, T] | null> {
  try {
    return await Promise.all([read(pair[0]), read(pair[1])]);
  } catch {
    return null;
  }
}

export async function agreed<T>(
  pair: ReaderPair,
  read: (reader: ReaderPair[number]) => Promise<T>,
  same: (a: T, b: T) => boolean,
): Promise<T | null> {
  try {
    const [first, second] = await Promise.all([read(pair[0]), read(pair[1])]);
    return same(first, second) ? first : null;
  } catch {
    return null;
  }
}

const sameText = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The Delay's nonces and timing, which two sources must agree on, and the chain clock. */
export async function readDelayState(
  pair: ReaderPair,
  delay: Address,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<DelayState | null> {
  const names = ['txNonce', 'queueNonce', 'txCooldown', 'txExpiration'] as const;
  // One request per node: the counters and the chain clock come from the same block, which also
  // means a node cannot answer them from two different heads.
  const read = async (reader: ReaderPair[number]): Promise<{ state: string; clock: bigint }> => {
    const answers = await readTogether(reader, [
      ...names.map((functionName) => ({
        to: delay,
        data: encodeFunctionData({ abi: delayAbi, functionName }),
      })),
      blockTimestampCall,
    ]);
    const values = names.map((functionName, at) =>
      decodeFunctionResult({
        abi: delayAbi,
        functionName,
        data: answers[at] ?? '0x',
      }).toString(),
    );
    const [clock] = decodeAbiParameters([{ type: 'uint256' }], answers[names.length] ?? '0x');
    return { state: values.join(','), clock };
  };
  // Two nodes are rarely at the same block, so only the Delay's values must match. The earlier
  // clock is kept: an item then looks ready no sooner than the slower node says.
  // Right after a queue or a stop one node can still be a block behind, and public nodes turn
  // away bursts; both pass within seconds, so only a failure that lasts is treated as no answer.
  let answers = await bothRead(pair, read);
  for (let retry = 0; retry < stateRetries; retry += 1) {
    if (answers !== null && answers[0].state === answers[1].state) break;
    await wait(receiptPollMs);
    answers = await bothRead(pair, read);
  }
  if (answers === null || answers[0].state !== answers[1].state) return null;
  const headTimestamp = answers[0].clock < answers[1].clock ? answers[0].clock : answers[1].clock;
  const [txNonce, queueNonce, cooldown, expiration] = answers[0].state.split(',').map(BigInt);
  if (
    txNonce === undefined ||
    queueNonce === undefined ||
    cooldown === undefined ||
    expiration === undefined ||
    queueNonce < txNonce
  ) {
    return null;
  }
  return { txNonce, queueNonce, cooldown, expiration, headTimestamp };
}

/** The Safe's next transaction number, from two sources that must agree. It is what a signed Safe transaction is bound to. */
export async function readSafeNonce(pair: ReaderPair, safe: Address): Promise<bigint | null> {
  const read = async (reader: ReaderPair[number]): Promise<bigint> =>
    decodeFunctionResult({
      abi: safeAbi,
      functionName: 'nonce',
      data: await reader.call(safe, encodeFunctionData({ abi: safeAbi, functionName: 'nonce' })),
    });
  return agreed(pair, read, (a, b) => a === b);
}

/**
 * Whether an address already holds code, from two sources that must agree. A guardian replacement deploys
 * its canceller at a fixed address, and the deployer refuses an address that is taken, so the batch would revert.
 */
export async function readHasCode(pair: ReaderPair, address: Address): Promise<boolean | null> {
  return agreed(
    pair,
    async (reader) => (await reader.code(address)) !== '0x',
    (a, b) => a === b,
  );
}

export interface ItemMeta {
  /** The hash the Delay stores for this queue slot. */
  txHash: Hex;
  /** Chain seconds at which the item was queued. */
  queuedAt: bigint;
}

export async function readItemMeta(
  pair: ReaderPair,
  delay: Address,
  nonce: bigint,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<ItemMeta | null> {
  const read = async (reader: ReaderPair[number]): Promise<string> => {
    const [hashData, createdData] = await readTogether(reader, [
      {
        to: delay,
        data: encodeFunctionData({ abi: delayAbi, functionName: 'txHash', args: [nonce] }),
      },
      {
        to: delay,
        data: encodeFunctionData({ abi: delayAbi, functionName: 'txCreatedAt', args: [nonce] }),
      },
    ]);
    const txHash = decodeFunctionResult({
      abi: delayAbi,
      functionName: 'txHash',
      data: hashData ?? '0x',
    });
    const queuedAt = decodeFunctionResult({
      abi: delayAbi,
      functionName: 'txCreatedAt',
      data: createdData ?? '0x',
    });
    return `${txHash},${queuedAt.toString()}`;
  };
  // As with the counters, a public node that turns a burst away answers again within seconds.
  let answer = await agreed(pair, read, sameText);
  for (let retry = 0; retry < stateRetries && answer === null; retry += 1) {
    await wait(receiptPollMs);
    answer = await agreed(pair, read, sameText);
  }
  if (answer === null) return null;
  const [txHash, queuedAt] = answer.split(',');
  return txHash === undefined || queuedAt === undefined
    ? null
    : { txHash: txHash as Hex, queuedAt: BigInt(queuedAt) };
}

/**
 * `evidence` is the raw results the core accepted, in the order of its read list. The signer is handed the
 * same bytes and asks the core again, so it never has to take the app's word that the chain shows a vault.
 */
export type VaultVerification =
  | Exclude<VaultCheck, { kind: 'protected' | 'error' }>
  | { kind: 'protected'; evidence: readonly Hex[] }
  | { kind: 'unavailable' };

/**
 * Reads everything the core wants to see, from two sources, and lets the core compare it
 * with the plan. "Protected" is only ever the core's answer to identical reads: a failed
 * read, a disagreement or a core error is "unavailable", never a pass.
 */
export async function verifyVault(
  pair: ReaderPair,
  vault: Pick<VaultCore, 'readCalls' | 'verify'>,
  config: VaultConfig,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<VaultVerification> {
  const calls = vault.readCalls(config);
  const read = async (reader: ReaderPair[number]): Promise<Hex[]> =>
    Promise.all(
      calls.map((call) =>
        call.data === null ? reader.code(call.to) : reader.call(call.to, call.data),
      ),
    );
  const same = (a: Hex[], b: Hex[]): boolean =>
    a.length === b.length && a.every((value, index) => sameText(value, b[index] ?? ''));
  // The reads go out together, and a public node turns such a burst away for a few seconds.
  let results = await agreed(pair, read, same);
  for (let retry = 0; retry < stateRetries && results === null; retry += 1) {
    await wait(receiptPollMs);
    results = await agreed(pair, read, same);
  }
  if (results === null) return { kind: 'unavailable' };
  const check = vault.verify(
    config,
    results.map((hex) => hexToBytes(hex)),
  );
  if (check.kind === 'error') return { kind: 'unavailable' };
  return check.kind === 'protected' ? { kind: 'protected', evidence: results } : check;
}

/** How long the flows wait between two looks at a receipt. */
export const receiptPollMs = 3_000;

const readRetries = 3;

/**
 * Looks again after a pause while a read has no answer. A public node can turn bursts away for
 * longer than a single request waits, and with two sources there is no other one to ask. Every
 * look still needs both, so a failure that lasts stays no answer.
 */
export async function settled<T>(
  sleep: (ms: number) => Promise<void>,
  read: () => Promise<T | null>,
): Promise<T | null> {
  let value = await read();
  for (let retry = 0; retry < readRetries && value === null; retry += 1) {
    await sleep(receiptPollMs);
    value = await read();
  }
  return value;
}

export type ReceiptLook =
  { kind: 'pending' } | { kind: 'reverted' } | { kind: 'success'; blockNumber: bigint };

/**
 * One look at a transaction's receipt. Both sources must have it: a single lying or lagging node
 * can neither confirm nor fail a transaction. Sources that disagree on the outcome leave it pending.
 */
export async function lookReceipt(pair: ReaderPair, hash: Hex): Promise<ReceiptLook> {
  const [first, second] = await Promise.allSettled(pair.map((reader) => reader.receipt(hash)));
  if (first?.status !== 'fulfilled' || second?.status !== 'fulfilled') return { kind: 'pending' };
  if (first.value === null || second.value === null) return { kind: 'pending' };
  if (first.value.status === 'reverted' && second.value.status === 'reverted') {
    return { kind: 'reverted' };
  }
  // A node that says reverted while the other says success is lying or on a fork: wait for them to agree.
  if (first.value.status !== second.value.status) return { kind: 'pending' };
  return {
    kind: 'success',
    blockNumber:
      first.value.blockNumber > second.value.blockNumber
        ? first.value.blockNumber
        : second.value.blockNumber,
  };
}

/** Looks again every few seconds until both sources have the receipt or the attempts run out. */
export async function awaitReceipt(
  pair: ReaderPair,
  hash: Hex,
  attempts: number,
  sleep: (ms: number) => Promise<void>,
): Promise<ReceiptLook> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const look = await lookReceipt(pair, hash);
    if (look.kind !== 'pending') return look;
    if (attempt + 1 < attempts) await sleep(receiptPollMs);
  }
  return { kind: 'pending' };
}

/**
 * The Safe nonce of a vault the chain shows as planned, or why there is none. Public nodes turn
 * away bursts and one can be a block behind; both pass within seconds, so the reads are tried a
 * few times. Both sources must still agree, so a failure that lasts is no answer.
 */
export async function readVaultNonce(
  pair: ReaderPair,
  vault: Pick<VaultCore, 'readCalls' | 'verify'>,
  config: VaultConfig,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<bigint | 'mismatch' | null> {
  for (let attempt = 0; attempt < stateRetries; attempt += 1) {
    if (attempt > 0) await wait(receiptPollMs);
    const check = await verifyVault(pair, vault, config);
    if (check.kind === 'mismatch') return 'mismatch';
    if (check.kind !== 'protected') continue;
    const nonce = await readSafeNonce(pair, config.safe);
    if (nonce !== null) return nonce;
  }
  return null;
}

/**
 * The answers to `calls` as two sources give them, or null unless both answered every call the same way. An empty
 * `data` is a code read of `to`.
 */
export async function readCallsAgreed(
  pair: ReaderPair,
  calls: readonly ReadCall[],
): Promise<Hex[] | null> {
  const read = async (reader: ReaderPair[number]): Promise<Hex[]> =>
    Promise.all(
      calls.map((call) =>
        call.data === null ? reader.code(call.to) : reader.call(call.to, call.data),
      ),
    );
  return agreed(
    pair,
    read,
    (a, b) => a.length === b.length && a.every((value, index) => sameText(value, b[index] ?? '')),
  );
}
