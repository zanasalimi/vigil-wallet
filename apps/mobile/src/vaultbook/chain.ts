import type { Address, Hex } from 'viem';

import type { ChainCall, GuardianFee } from '../../modules/signer';
import { chainById, type SupportedChain } from '../chains/chains';
import type { ChainAccess, ReadLane, ReaderPair } from '../rpc/access';
import { readBalance, readFees, readNonce } from '../rpc/crossCheck';
import { bufferL1Fee, maxFeePerGas as feeCap } from '../send/fees';
import { buildUnsignedTransaction } from '../send/transaction';
import { receiptPollMs } from '../vaults/chainRead';
import { vaultChainId } from './network';

export function vaultChain(): SupportedChain {
  return chainById(vaultChainId);
}

export function vaultPair(access: ChainAccess, lane?: ReadLane): ReaderPair | null {
  return access.signingPair(vaultChain(), lane);
}

/**
 * Runs each `eth_call` on both sources and returns the answers only when the two agree byte for
 * byte, as lowercase hex with the prefix. A failed read or a disagreement is no answer.
 */
export async function agreedCalls(
  pair: ReaderPair,
  calls: readonly ChainCall[],
): Promise<Hex[] | null> {
  try {
    const answers: Hex[] = [];
    for (const call of calls) {
      const to = call.to as Address;
      const data: Hex = `0x${call.data}`;
      const [first, second] = await Promise.all([pair[0].call(to, data), pair[1].call(to, data)]);
      if (first.toLowerCase() !== second.toLowerCase()) return null;
      answers.push(first.toLowerCase() as Hex);
    }
    return answers;
  } catch {
    return null;
  }
}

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

// A free node turning a burst away fails one read; the pool rests it, so a fresh pair avoids it.
const pairAttempts = 3;

/** Runs `read` on fresh pairs of sources until one answers, so one rate-limited node does not fail it. */
export async function onFreshPairs<T>(
  pairs: () => ReaderPair | null,
  read: (pair: ReaderPair) => Promise<T | null>,
): Promise<T | null> {
  for (let attempt = 0; attempt < pairAttempts; attempt += 1) {
    const pair = pairs();
    if (pair === null) return null;
    const answer = await read(pair);
    if (answer !== null) return answer;
  }
  return null;
}

/**
 * Whether an address has sent a transaction or holds a balance, from two sources. Null when that
 * cannot be judged.
 */
export async function addressUsed(pair: ReaderPair, address: Address): Promise<boolean | null> {
  const [nonce, balance] = await Promise.all([
    readNonce(pair, address),
    readBalance(pair, address),
  ]);
  if (nonce.kind === 'unavailable' || balance.kind === 'unavailable') return null;
  if (balance.kind === 'single') return null;
  return nonce.value > 0 || balance.value > 0n;
}

/**
 * Whether each guardian key has ever sent a transaction or holds a balance, so a guardian pairing
 * picks a key nobody has used. Keys are read in order, skipping `taken` (indexes the book already
 * gives a pairing), and reading stops at the first one free on chain: the pairing takes the lowest
 * free key, so every key after it is reported used rather than read. Free nodes turn a burst of
 * reads for all keys away. Both sources must agree on every key read; a key that cannot be judged
 * on any pair is an error, never "unused".
 */
export async function usedOnChain(
  pairs: () => ReaderPair | null,
  addresses: readonly string[],
  taken: ReadonlySet<number>,
): Promise<boolean[] | null> {
  const used: boolean[] = addresses.map(() => true);
  for (let index = 0; index < addresses.length; index += 1) {
    if (taken.has(index)) continue;
    const answer = await onFreshPairs(pairs, (pair) =>
      addressUsed(pair, addresses[index] as Address),
    );
    if (answer === null) return null;
    if (!answer) {
      used[index] = false;
      return used;
    }
  }
  return used;
}

export interface FeeRead {
  fee: GuardianFee;
  /** Wei the paying account holds, from two sources that agreed or the lower of two that did not. */
  balance: bigint;
  maxFeePerGas: bigint;
}

/** The nonce and fees a guardian transaction from `from` is built with, read from two sources. */
export async function readGuardianFee(
  pair: ReaderPair,
  from: Address,
  gasLimit: bigint,
): Promise<FeeRead | null> {
  const [nonce, fees, balance] = await Promise.all([
    readNonce(pair, from),
    readFees(pair),
    readBalance(pair, from),
  ]);
  if (nonce.kind === 'unavailable' || nonce.kind === 'single') return null;
  if (fees.kind === 'unavailable' || fees.kind === 'single') return null;
  if (balance.kind === 'unavailable' || balance.kind === 'single') return null;
  const maxFeePerGas = feeCap(fees.value.baseFee, fees.value.priorityFee);
  return {
    fee: {
      nonce: String(nonce.value),
      maxFeePerGas: maxFeePerGas.toString(),
      maxPriorityFeePerGas: fees.value.priorityFee.toString(),
      gasLimit: gasLimit.toString(),
    },
    balance: balance.value,
    maxFeePerGas,
  };
}

/**
 * What an OP Stack node adds on top of the gas for a sweep of the whole balance to `to`, with the
 * margin a send carries. Zero on a chain without that fee; null when neither source can read it.
 */
export async function readSweepL1Reserve(
  pair: ReaderPair,
  to: string,
  priced: FeeRead,
): Promise<bigint | null> {
  const chain = vaultChain();
  if (chain.feeModel !== 'op-stack') return 0n;
  const unsigned = buildUnsignedTransaction({
    chainId: chain.id,
    nonce: Number(priced.fee.nonce),
    call: { to: to as Address, value: priced.balance, data: '0x' },
    gas: BigInt(priced.fee.gasLimit),
    fees: {
      maxFeePerGas: priced.maxFeePerGas,
      maxPriorityFeePerGas: BigInt(priced.fee.maxPriorityFeePerGas),
    },
  });
  // Either node can overstate the fee, which would leave money behind, so the lower answer is used.
  const answers = await Promise.allSettled(pair.map((reader) => reader.l1Fee(unsigned)));
  const fees = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []));
  if (fees.length === 0) return null;
  return bufferL1Fee(fees.reduce((low, fee) => (fee < low ? fee : low)));
}
