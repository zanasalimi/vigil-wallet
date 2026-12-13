import type { Address } from 'viem';

import type { ReaderPair } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';

// A chain cannot have more than 2^64 blocks, so the search ends in at most 64 reads.
const maxReads = 64;

async function firstBlockWithCode(reader: ChainReader, address: Address): Promise<bigint | null> {
  const head = (await reader.head()).number;
  // A block the source cannot answer for, such as one below its pruned history, is unknown.
  const hasCode = (block: bigint): Promise<boolean | null> =>
    reader.codeAt(address, block).then(
      (code) => code !== '0x',
      () => null,
    );
  if ((await hasCode(head)) !== true) return null;
  // Invariant: code at `high`; below `low`, no code or unknown.
  let low = 0n;
  let high = head;
  for (let reads = 0; low < high; reads += 1) {
    if (reads >= maxReads) return null;
    const middle = (low + high) / 2n;
    if ((await hasCode(middle)) === true) high = middle;
    else low = middle + 1n;
  }
  // An unknown block was passed over as if empty, so the answer stands only once the block
  // before it is read and has no code.
  if (high === 0n) return high;
  return (await hasCode(high - 1n)) === false ? high : null;
}

/**
 * The block a contract first has code in, found by bisecting `eth_getCode` on each source.
 * It only decides where a log scan starts, so when the two disagree the earlier answer wins:
 * starting too early costs time. A source that cannot tell, because it has pruned the state
 * before the contract or fails, is left out and the other one decides. A start that is too
 * late cannot hide a withdrawal: every waiting item must be found against the Delay's own
 * counters, or the queue is not shown at all.
 * With no answer from either the result is null and the caller scans from the start.
 */
export async function findCreationBlock(
  pair: ReaderPair,
  address: Address,
): Promise<bigint | null> {
  const answers = await Promise.all(
    pair.map((reader) => firstBlockWithCode(reader, address).catch(() => null)),
  );
  return answers.reduce<bigint | null>(
    (earliest, block) =>
      block === null ? earliest : earliest === null || block < earliest ? block : earliest,
    null,
  );
}
