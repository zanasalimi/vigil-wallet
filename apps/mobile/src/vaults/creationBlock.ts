import type { Address } from 'viem';

import type { ReaderPair } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';

// A chain cannot have more than 2^64 blocks; with five ways to split a range each round, a
// search never needs more than this many rounds.
const maxRounds = 28;
// Matches what a public node answers at once from one client, so a round costs one round trip.
const probesPerRound = 4n;

async function firstBlockWithCode(reader: ChainReader, address: Address): Promise<bigint | null> {
  const head = (await reader.head()).number;
  // A block the source cannot answer for, such as one below its pruned history, is unknown.
  const hasCode = (block: bigint): Promise<boolean | null> =>
    reader.codeAt(address, block).then(
      (code) => code !== '0x',
      () => null,
    );
  // Invariant: code at `high` once it has moved off the head, which is read at the end together
  // with the block before the answer; below `low`, no code or unknown.
  let low = 0n;
  let high = head;
  for (let round = 0; low < high; round += 1) {
    if (round >= maxRounds) return null;
    const span = high - low;
    const points = new Set<bigint>();
    for (let step = 1n; step <= probesPerRound; step += 1n) {
      points.add(low + (span * step) / (probesPerRound + 1n));
    }
    // Asked together; a point equal to `high` is already known to have code.
    const probes = [...points].filter((point) => point < high).sort((x, y) => (x < y ? -1 : 1));
    const answers = await Promise.all(probes.map(hasCode));
    const firstWithCode = answers.indexOf(true);
    const lastEmpty = firstWithCode === -1 ? probes.length - 1 : firstWithCode - 1;
    if (firstWithCode !== -1) high = probes[firstWithCode] ?? high;
    const below = probes[lastEmpty];
    if (below !== undefined) low = below + 1n;
    if (probes.length === 0) low = high;
  }
  // An unknown block was passed over as if empty, so the answer stands only once the block
  // before it is read and has no code.
  const [atAnswer, before] = await Promise.all([
    high === head ? hasCode(high) : Promise.resolve(true),
    high === 0n ? Promise.resolve(false) : hasCode(high - 1n),
  ]);
  return atAnswer === true && before === false ? high : null;
}

/**
 * Whether `reader` has code at `block` and none just before it: true agrees, false has code
 * earlier and must be searched, null cannot tell (pruned or failing) and is left out.
 */
async function confirms(
  reader: ChainReader,
  address: Address,
  block: bigint,
): Promise<boolean | null> {
  const has = (at: bigint): Promise<boolean | null> =>
    reader.codeAt(address, at).then(
      (code) => code !== '0x',
      () => null,
    );
  const [atBlock, before] = await Promise.all([has(block), block === 0n ? false : has(block - 1n)]);
  if (atBlock === null || before === null) return null;
  // No code at the block means this source sees the contract later, so the earlier answer stands.
  return !before;
}

/**
 * The block a contract first has code in, found by bisecting `eth_getCode` on the first source
 * and confirming the answer on the second with two reads, which is half the requests of
 * bisecting both. It only decides where a log scan starts, so when the two disagree the earlier
 * answer wins: starting too early costs time. A source that cannot tell, because it has pruned
 * the state before the contract or fails, is left out and the other one decides. A start that
 * is too late cannot hide a withdrawal: every waiting item must be found against the Delay's
 * own counters, or the queue is not shown at all.
 * With no answer from either the result is null and the caller scans from the start.
 */
export async function findCreationBlock(
  pair: ReaderPair,
  address: Address,
): Promise<bigint | null> {
  const [primary, other] = pair;
  const first = await firstBlockWithCode(primary, address).catch(() => null);
  if (first === null) return firstBlockWithCode(other, address).catch(() => null);
  const agreement = await confirms(other, address, first);
  if (agreement !== false) return first;
  const second = await firstBlockWithCode(other, address).catch(() => null);
  return second === null || first < second ? first : second;
}
