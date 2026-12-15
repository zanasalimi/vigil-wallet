import type { SentRecord } from '../store/persona';
import type { PreparedSend } from '../send/prepare';
import { extraCost, originalMaxFee, preparedFor, shortfall, type ReadyPlan } from './replacement';

const record = {
  amount: 1_000n,
  token: null,
  gasLimit: 21_000n,
  maxFeePerGas: 10n,
  l1FeeBuffer: 5n,
} as SentRecord;

const prepared = (maxTotalFee: bigint) => ({ maxTotalFee }) as PreparedSend;

function plan(balance: bigint | null): ReadyPlan {
  return {
    ok: true,
    slow: prepared(220_000n),
    fast: prepared(240_000n),
    fastest: prepared(300_000n),
    blocked: false,
    balance,
  };
}

describe('replacement helpers', () => {
  it('maps Slow, Normal and Fast to the plan fee levels', () => {
    const ready = plan(null);
    expect(preparedFor(ready, 'slow')).toBe(ready.slow);
    expect(preparedFor(ready, 'normal')).toBe(ready.fast);
    expect(preparedFor(ready, 'fast')).toBe(ready.fastest);
  });

  it('prices the original at its gas limit times its max fee plus the data fee', () => {
    expect(originalMaxFee(record)).toBe(210_005n);
  });

  it('shows the extra cost over the original, never below zero', () => {
    expect(extraCost(prepared(240_005n), record)).toBe(30_000n);
    expect(extraCost(prepared(100n), record)).toBe(0n);
  });

  describe('shortfall', () => {
    it('is null when the balance covers the value and the fee of a speed up', () => {
      expect(shortfall(plan(241_000n), prepared(240_000n), record, 'speed-up')).toBeNull();
    });

    it('counts the value of a native speed up', () => {
      expect(shortfall(plan(240_500n), prepared(240_000n), record, 'speed-up')).toBe(500n);
    });

    it('counts only the fee for a cancel and for a token send', () => {
      expect(shortfall(plan(239_000n), prepared(240_000n), record, 'cancel')).toBe(1_000n);
      const token = {
        ...record,
        token: '0x1111111111111111111111111111111111111111',
      } as SentRecord;
      expect(shortfall(plan(239_000n), prepared(240_000n), token, 'speed-up')).toBe(1_000n);
    });

    it('is null when the balance could not be read', () => {
      expect(shortfall(plan(null), prepared(240_000n), record, 'cancel')).toBeNull();
    });
  });
});
