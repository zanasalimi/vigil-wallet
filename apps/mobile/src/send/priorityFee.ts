import type { SupportedChain } from '../chains/chains';
import type { ReaderPair } from '../rpc/access';
import { maxFeePerGas as capFor, type FeePair } from './fees';

const historyBlocks = 10;
const percentile = 90;
const gwei = 10n ** 9n;
// Ethereum chains have a real tip market; rollups barely do, so their floor is a thousandth.
const ethereumFloor = gwei;
const rollupFloor = gwei / 1000n;
const ethereumChains: ReadonlySet<number> = new Set([1, 11155111]);

/** The value at the 90th percentile of per-block tips, rounded up to the next block. */
export function percentileTip(tips: readonly bigint[]): bigint {
  if (tips.length === 0) return 0n;
  const sorted = [...tips].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const index = Math.ceil((sorted.length * percentile) / 100) - 1;
  return sorted[Math.max(0, index)] ?? 0n;
}

/**
 * Fees for a revoke, which must land fast: the 90th percentile tip of the last ten blocks,
 * never below the chain's floor, and a cap of twice the next base fee plus that tip. Both
 * sources must answer, and the higher figure of each wins, so one lagging endpoint cannot make
 * the revoke slow.
 */
export async function highPriorityFees(
  pair: ReaderPair,
  chain: SupportedChain,
): Promise<FeePair | null> {
  const settled = await Promise.allSettled(
    pair.map((reader) => reader.feeHistory(historyBlocks, percentile)),
  );
  const histories = settled.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  );
  if (histories.length < pair.length) return null;
  const floor = ethereumChains.has(chain.id) ? ethereumFloor : rollupFloor;
  const tip = histories.reduce((best, history) => {
    const candidate = percentileTip(history.tips);
    return candidate > best ? candidate : best;
  }, floor);
  const baseFee = histories.reduce(
    (best, history) => (history.nextBaseFee > best ? history.nextBaseFee : best),
    0n,
  );
  return { maxPriorityFeePerGas: tip, maxFeePerGas: capFor(baseFee, tip) };
}
