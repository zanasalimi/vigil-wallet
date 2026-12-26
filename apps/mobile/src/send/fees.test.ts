import fc from 'fast-check';

import {
  bufferL1Fee,
  gasLimitFor,
  maxFeePerGas,
  maxTotalFee,
  replacementOptions,
  type FeePair,
} from './fees';

describe('fee rules', () => {
  it('sets the max fee to twice the base fee plus the priority fee', () => {
    expect(maxFeePerGas(10n, 3n)).toBe(23n);
  });

  it('uses the estimate unchanged for a native send to a plain address', () => {
    // A transfer that creates a new account costs more than 21,000 on networks that charge for state.
    expect(gasLimitFor({ nativeToPlainAddress: true, estimate: 207_391n })).toBe(207_391n);
    expect(gasLimitFor({ nativeToPlainAddress: true, estimate: 21_000n })).toBe(21_000n);
  });

  it('never goes below 21,000 for a native send to a plain address', () => {
    expect(gasLimitFor({ nativeToPlainAddress: true, estimate: 0n })).toBe(21_000n);
  });

  it('adds 20 percent to an estimate, rounded up', () => {
    expect(gasLimitFor({ nativeToPlainAddress: false, estimate: 65_000n })).toBe(78_000n);
    expect(gasLimitFor({ nativeToPlainAddress: false, estimate: 65_001n })).toBe(78_002n);
  });

  it('adds 25 percent to the layer-one fee, rounded up', () => {
    expect(bufferL1Fee(0n)).toBe(0n);
    expect(bufferL1Fee(100n)).toBe(125n);
    expect(bufferL1Fee(101n)).toBe(127n);
  });

  it('adds the buffered layer-one fee to gas times max fee', () => {
    expect(maxTotalFee({ gasLimit: 21_000n, maxFeePerGas: 10n, l1FeeBuffer: 5n })).toBe(210_005n);
  });

  it('never buffers below the true value', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 30n }), (value) => {
        expect(bufferL1Fee(value) >= value).toBe(true);
        expect(gasLimitFor({ nativeToPlainAddress: false, estimate: value }) >= value).toBe(true);
      }),
    );
  });
});

describe('replacementOptions', () => {
  const quote = { baseFee: 10n, priorityFee: 2n };
  const old: FeePair = { maxFeePerGas: 100n, maxPriorityFeePerGas: 8n };

  it('raises Fast to at least 12.5 percent over the old fees', () => {
    const { fast } = replacementOptions(old, quote);
    expect(fast).toEqual({ maxFeePerGas: 113n, maxPriorityFeePerGas: 9n });
  });

  it('raises Slow to the 11 percent over the old fees that nodes accept, even below the network', () => {
    const { slow } = replacementOptions(old, quote);
    expect(slow).toEqual({ maxFeePerGas: 111n, maxPriorityFeePerGas: 9n });
    const cheap: FeePair = { maxFeePerGas: 10n, maxPriorityFeePerGas: 1n };
    expect(replacementOptions(cheap, quote).slow).toEqual({
      maxFeePerGas: 12n,
      maxPriorityFeePerGas: 2n,
    });
  });

  it('raises Fastest to at least 50 percent over the old fees', () => {
    const { fastest } = replacementOptions(old, quote);
    expect(fastest).toEqual({ maxFeePerGas: 150n, maxPriorityFeePerGas: 12n });
  });

  it('follows the network when it moved above the old fees', () => {
    const cheap: FeePair = { maxFeePerGas: 10n, maxPriorityFeePerGas: 1n };
    const { fast, fastest } = replacementOptions(cheap, quote);
    expect(fast).toEqual({ maxFeePerGas: 22n, maxPriorityFeePerGas: 2n });
    expect(fastest).toEqual({ maxFeePerGas: 24n, maxPriorityFeePerGas: 4n });
  });

  it('blocks a replacement above five times the current suggestion', () => {
    const huge: FeePair = { maxFeePerGas: 1_000n, maxPriorityFeePerGas: 500n };
    expect(replacementOptions(huge, quote).blocked).toBe(true);
    const modest: FeePair = { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n };
    expect(replacementOptions(modest, quote).blocked).toBe(false);
  });

  it('never lets the priority fee exceed the max fee', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        (maxFee, tip, base, priority) => {
          const options = replacementOptions(
            { maxFeePerGas: maxFee, maxPriorityFeePerGas: tip > maxFee ? maxFee : tip },
            { baseFee: base, priorityFee: priority },
          );
          expect(options.fast.maxPriorityFeePerGas <= options.fast.maxFeePerGas).toBe(true);
          expect(options.fastest.maxPriorityFeePerGas <= options.fastest.maxFeePerGas).toBe(true);
        },
      ),
    );
  });
});
