import type { Address, Hex } from 'viem';

import type { BlockHead, ChainReader } from './reader';

/** Seconds two sources' newest blocks may differ before they count as disagreeing (contract). */
export const headTolerance = 24;

export type Reading<T> =
  | { kind: 'agree'; value: T; blockNumber?: bigint }
  | { kind: 'disagree'; value: T; blockNumber?: bigint }
  /** Only one source answered. Fine for display, never enough for a signing input. */
  | { kind: 'single'; value: T; blockNumber?: bigint }
  | { kind: 'unavailable' };

type Pair = readonly [ChainReader, ChainReader];

async function settle<T>(pair: Pair, read: (reader: ChainReader) => Promise<T>) {
  return Promise.allSettled([read(pair[0]), read(pair[1])]);
}

/**
 * Native balance from two sources at one common block, so a lagging source cannot look like
 * a different balance. When they differ the lower amount is returned: never overstate funds.
 */
export async function readBalance(pair: Pair, address: Address): Promise<Reading<bigint>> {
  const heads = await settle(pair, (reader) => reader.head());
  const numbers = heads.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value.number] : [],
  );
  if (numbers.length === 0) return { kind: 'unavailable' };
  const common = numbers.reduce((low, next) => (next < low ? next : low));
  const balances = await settle(pair, (reader) => reader.balance(address, common));
  const values = balances.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  );
  const [first, second] = values;
  if (first === undefined) return { kind: 'unavailable' };
  if (second === undefined) return { kind: 'single', value: first, blockNumber: common };
  return first === second
    ? { kind: 'agree', value: first, blockNumber: common }
    : { kind: 'disagree', value: first < second ? first : second, blockNumber: common };
}

/**
 * Token balances of one owner at a block both sources know, as the lower of the two answers when
 * both gave one. A token neither source answered for is null: unknown, never zero.
 */
export async function readTokenBalances(
  pair: Pair,
  owner: Address,
  tokens: readonly Address[],
  blockNumber: bigint,
): Promise<(bigint | null)[]> {
  if (tokens.length === 0) return [];
  const answers = await settle(pair, (reader) => reader.tokenBalances(owner, tokens, blockNumber));
  const lists = answers.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  return tokens.map((_, at) => {
    const values = lists.flatMap((list) => {
      const value = list[at];
      return value === null || value === undefined ? [] : [value];
    });
    return values.length === 0 ? null : values.reduce((low, next) => (next < low ? next : low));
  });
}

/** Pending transaction count from two sources. The higher one wins so a nonce is never reused. */
export async function readNonce(pair: Pair, address: Address): Promise<Reading<number>> {
  const counts = await settle(pair, (reader) => reader.transactionCount(address, 'pending'));
  const [a, b] = counts;
  if (a.status !== 'fulfilled' || b.status !== 'fulfilled') return { kind: 'unavailable' };
  return a.value === b.value
    ? { kind: 'agree', value: a.value }
    : { kind: 'disagree', value: Math.max(a.value, b.value) };
}

/** Contract code at an address from two sources. A recipient that looks like a person on one and a contract on the other is a disagreement. */
export async function readCode(pair: Pair, address: Address): Promise<Reading<Hex>> {
  const codes = await settle(pair, (reader) => reader.code(address));
  const [a, b] = codes;
  if (a.status !== 'fulfilled' || b.status !== 'fulfilled') return { kind: 'unavailable' };
  if (a.value === b.value) return { kind: 'agree', value: a.value };
  // Prefer the answer that says "contract", the cautious reading for a recipient.
  return { kind: 'disagree', value: a.value.length >= b.value.length ? a.value : b.value };
}

export interface FeeInputs {
  baseFee: bigint;
  priorityFee: bigint;
  /** Unix seconds of the newest block read, for the core to hold against the system clock. */
  headTimestamp: bigint;
}

function newer(a: BlockHead, b: BlockHead): BlockHead {
  return a.number >= b.number ? a : b;
}

/** Base fee from the newer head and the mean of the two priority-fee suggestions, rounded up. */
export async function readFees(pair: Pair): Promise<Reading<FeeInputs>> {
  const [heads, tips] = await Promise.all([
    settle(pair, (reader) => reader.head()),
    settle(pair, (reader) => reader.priorityFee()),
  ]);
  const [headA, headB] = heads;
  const [tipA, tipB] = tips;
  if (
    headA.status !== 'fulfilled' ||
    headB.status !== 'fulfilled' ||
    tipA.status !== 'fulfilled' ||
    tipB.status !== 'fulfilled'
  ) {
    return { kind: 'unavailable' };
  }
  const best = newer(headA.value, headB.value);
  const gap = headA.value.timestamp - headB.value.timestamp;
  const apart = (gap < 0n ? -gap : gap) > BigInt(headTolerance);
  const base = best.baseFeePerGas;
  if (base === null) return { kind: 'unavailable' };
  const value = {
    baseFee: base,
    priorityFee: (tipA.value + tipB.value + 1n) / 2n,
    headTimestamp: best.timestamp,
  };
  return { kind: apart ? 'disagree' : 'agree', value, blockNumber: best.number };
}
