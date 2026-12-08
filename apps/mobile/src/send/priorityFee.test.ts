import { fakeReader } from '../../test/fakes/reader';
import { chainById } from '../chains/chains';
import { highPriorityFees, percentileTip } from './priorityFee';

const gwei = 10n ** 9n;

describe('percentileTip', () => {
  it('takes the 90th percentile of the tips', () => {
    const tips = Array.from({ length: 10 }, (_, i) => BigInt(i + 1));
    expect(percentileTip(tips)).toBe(9n);
  });

  it('is zero for no tips', () => {
    expect(percentileTip([])).toBe(0n);
  });
});

function pair(a: { next: bigint; tips: bigint[] }, b: { next: bigint; tips: bigint[] } | 'down') {
  const reader = (history: { next: bigint; tips: bigint[] }) =>
    fakeReader('r', {
      feeHistory: (blocks, percentile) => {
        expect([blocks, percentile]).toEqual([10, 90]);
        return Promise.resolve({ nextBaseFee: history.next, tips: history.tips });
      },
    });
  return [
    reader(a),
    b === 'down'
      ? fakeReader('x', { feeHistory: () => Promise.reject(new Error('down')) })
      : reader(b),
  ] as const;
}

describe('highPriorityFees', () => {
  const eth = chainById(11155111);
  const l2 = chainById(8453);

  it('prices the tip at the 90th percentile and the cap at twice the base fee plus the tip', async () => {
    const tips = Array.from({ length: 10 }, (_, i) => BigInt(i + 1) * 2n * gwei);
    const fees = await highPriorityFees(
      pair({ next: 5n * gwei, tips }, { next: 5n * gwei, tips }),
      eth,
    );
    expect(fees).toEqual({
      maxPriorityFeePerGas: 18n * gwei,
      maxFeePerGas: 10n * gwei + 18n * gwei,
    });
  });

  it('never goes under 1 gwei on Ethereum chains', async () => {
    const fees = await highPriorityFees(
      pair({ next: gwei, tips: [1n] }, { next: gwei, tips: [1n] }),
      eth,
    );
    expect(fees?.maxPriorityFeePerGas).toBe(gwei);
  });

  it('floors an L2 at 0.001 gwei', async () => {
    const fees = await highPriorityFees(
      pair({ next: gwei, tips: [0n] }, { next: gwei, tips: [0n] }),
      l2,
    );
    expect(fees?.maxPriorityFeePerGas).toBe(gwei / 1000n);
  });

  it('takes the higher of the two sources, so neither can pull the tip down', async () => {
    const fees = await highPriorityFees(
      pair({ next: 2n * gwei, tips: [3n * gwei] }, { next: 4n * gwei, tips: [5n * gwei] }),
      eth,
    );
    expect(fees).toEqual({
      maxPriorityFeePerGas: 5n * gwei,
      maxFeePerGas: 8n * gwei + 5n * gwei,
    });
  });

  it('gives nothing when a source does not answer', async () => {
    expect(await highPriorityFees(pair({ next: gwei, tips: [gwei] }, 'down'), eth)).toBeNull();
  });
});
