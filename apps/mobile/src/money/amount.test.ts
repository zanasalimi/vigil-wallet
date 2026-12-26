import fc from 'fast-check';

import {
  formatFeeFiat,
  formatFiat,
  formatPercent,
  formatFeeCeiling,
  formatPrice,
  formatTokenDetail,
  formatBalance,
  formatTokenFixed,
  formatTokenList,
  fiatValueE18,
  groupDigits,
  isReadableDecimals,
  parseUnits,
} from './amount';

const decimalsArb = fc.integer({ min: 0, max: 36 });
const amountArb = fc.bigInt({ min: 0n, max: 10n ** 45n });

describe('parseUnits', () => {
  it('parses whole and fractional input into base units', () => {
    expect(parseUnits('1', 18)).toEqual({ ok: true, value: 10n ** 18n });
    expect(parseUnits('0.050000000000000001', 18)).toEqual({ ok: true, value: 50000000000000001n });
    expect(parseUnits('2950', 6)).toEqual({ ok: true, value: 2950000000n });
    expect(parseUnits('.5', 6)).toEqual({ ok: true, value: 500000n });
    expect(parseUnits('5.', 6)).toEqual({ ok: true, value: 5000000n });
  });

  it('rejects more decimals than the token has', () => {
    expect(parseUnits('1.0000001', 6)).toEqual({ ok: false, reason: 'too-many-decimals' });
    expect(parseUnits('0.5', 0)).toEqual({ ok: false, reason: 'too-many-decimals' });
  });

  it('allows trailing zeros beyond the token precision only when they are zeros', () => {
    expect(parseUnits('1.500000', 6)).toEqual({ ok: true, value: 1500000n });
    expect(parseUnits('1.5000000', 6)).toEqual({ ok: false, reason: 'too-many-decimals' });
  });

  it('rejects text that is not a plain decimal number', () => {
    for (const text of ['', ' ', '.', 'abc', '1e3', '-1', '+1', '1,5', '1.2.3', '0x10', '١٢']) {
      expect(parseUnits(text, 18).ok).toBe(false);
    }
  });

  it('round-trips every non-negative amount through the full-precision text', () => {
    fc.assert(
      fc.property(amountArb, decimalsArb, (value, decimals) => {
        const text = formatTokenDetail(value, decimals).replaceAll(',', '');
        expect(parseUnits(text, decimals)).toEqual({ ok: true, value });
      }),
    );
  });
});

describe('groupDigits', () => {
  it('inserts a separator every three digits', () => {
    expect(groupDigits('0')).toBe('0');
    expect(groupDigits('999')).toBe('999');
    expect(groupDigits('1000')).toBe('1,000');
    expect(groupDigits('1234567')).toBe('1,234,567');
  });
});

describe('formatTokenFixed', () => {
  it('always shows four places and rounds down', () => {
    expect(formatTokenFixed(9200000000000000000n, 18)).toBe('9.2000');
    expect(formatTokenFixed(1999999999999999999n, 18)).toBe('1.9999');
    expect(formatTokenFixed(0n, 18)).toBe('0.0000');
    expect(formatTokenFixed(1234567n * 10n ** 18n, 18)).toBe('1,234,567.0000');
  });

  it('pads a token with fewer places', () => {
    expect(formatTokenFixed(1500000n, 6)).toBe('1.5000');
    expect(formatTokenFixed(7n, 0)).toBe('7.0000');
  });
});

describe('formatTokenList', () => {
  it('rounds down to four decimals and strips trailing zeros', () => {
    expect(formatTokenList(2418000000000000000n, 18)).toBe('2.418');
    expect(formatTokenList(1104600000000000000000n, 18)).toBe('1,104.6');
    expect(formatTokenList(0n, 18)).toBe('0');
    expect(formatTokenList(1999999999999999999n, 18)).toBe('1.9999');
  });

  it('shows a marker below the display precision', () => {
    expect(formatTokenList(99999999999999n, 18)).toBe('< 0.0001');
    expect(formatTokenList(1n, 18)).toBe('< 0.0001');
    expect(formatTokenList(100000000000000n, 18)).toBe('0.0001');
  });

  it('handles tokens with zero decimals', () => {
    expect(formatTokenList(12345n, 0)).toBe('12,345');
  });

  it('uses a true minus for negative values', () => {
    expect(formatTokenList(-50000000000000000n, 18)).toBe('\u22120.05');
  });

  it('never rounds a non-zero balance to zero or above its true value', () => {
    fc.assert(
      fc.property(amountArb, decimalsArb, (value, decimals) => {
        const text = formatTokenList(value, decimals);
        if (value === 0n) {
          expect(text).toBe('0');
          return;
        }
        if (text.startsWith('<')) {
          expect(value * 10n ** 4n < 10n ** BigInt(decimals)).toBe(true);
          return;
        }
        expect(text).not.toBe('0');
        const plain = text.replaceAll(',', '');
        const parsed = parseUnits(plain, Math.max(decimals, 4));
        if (!parsed.ok) throw new Error('unparseable output');
        const shifted = value * 10n ** BigInt(Math.max(decimals, 4) - decimals);
        expect(parsed.value <= shifted).toBe(true);
      }),
    );
  });
});

describe('formatTokenDetail', () => {
  it('keeps full precision', () => {
    expect(formatTokenDetail(50000000000000001n, 18)).toBe('0.050000000000000001');
    expect(formatTokenDetail(2950000000n, 6)).toBe('2,950');
    expect(formatTokenDetail(0n, 6)).toBe('0');
  });
});

describe('formatFeeCeiling', () => {
  it('shows seven decimal places', () => {
    expect(formatFeeCeiling(5_200_000_000_000n, 18)).toBe('0.0000052');
    expect(formatFeeCeiling(0n, 18)).toBe('0');
    expect(formatFeeCeiling(10n ** 18n, 18)).toBe('1');
  });

  it('rounds up, so a fee is never shown below what it can cost', () => {
    expect(formatFeeCeiling(5_200_000_000_001n, 18)).toBe('0.0000053');
    expect(formatFeeCeiling(1n, 18)).toBe('0.0000001');
    expect(formatFeeCeiling(366_572_443_504n, 18)).toBe('0.0000004');
  });

  it('carries into the whole part', () => {
    expect(formatFeeCeiling(10n ** 18n + 1n, 18)).toBe('1.0000001');
    expect(formatFeeCeiling(999_999_999_999_999_999n, 18)).toBe('1');
  });

  it('is exact for a token with fewer decimals', () => {
    expect(formatFeeCeiling(1_500_000n, 6)).toBe('1.5');
  });

  it('never shows less than the value', () => {
    fc.assert(
      fc.property(amountArb, decimalsArb, (value, decimals) => {
        const shown = formatFeeCeiling(value, decimals).replace(/,/gu, '');
        const [whole = '0', fraction = ''] = shown.split('.');
        const scaled = BigInt(whole + fraction.padEnd(decimals, '0').slice(0, decimals));
        expect(scaled >= value).toBe(true);
      }),
    );
  });
});

describe('isReadableDecimals', () => {
  it('accepts 0 to 36 only', () => {
    expect(isReadableDecimals(0)).toBe(true);
    expect(isReadableDecimals(36)).toBe(true);
    expect(isReadableDecimals(37)).toBe(false);
    expect(isReadableDecimals(-1)).toBe(false);
    expect(isReadableDecimals(1.5)).toBe(false);
  });
});

describe('fiat', () => {
  const e18 = 10n ** 18n;

  it('computes a value in USD e18 from a balance and a price', () => {
    expect(fiatValueE18(2n * 10n ** 18n, 18, 3686n * e18)).toBe(7372n * e18);
    expect(fiatValueE18(5_000_000n, 6, 999870000000000000n)).toBe(4999350000000000000n);
  });

  it('formats cents with half-up rounding and separators', () => {
    expect(formatFiat(12480520000000000000000n)).toBe('$12,480.52');
    expect(formatFiat(5000000000000000n)).toBe('$0.01');
    expect(formatFiat(4999999999999999n)).toBe('< $0.01');
    expect(formatFiat(0n)).toBe('$0.00');
    expect(formatFiat(1005000000000000000n)).toBe('$1.01');
  });

  it('formats prices by magnitude', () => {
    expect(formatPrice(3686100000000000000000n)).toBe('$3,686.10');
    expect(formatPrice(999870000000000000n)).toBe('$0.9999');
    expect(formatPrice(431200000000000n)).toBe('$0.0004312');
    expect(formatPrice(1000000000000000000n)).toBe('$1.00');
    expect(formatPrice(431250000000000n)).toBe('$0.0004313');
  });

  it('formats percent change from two prices with a true minus', () => {
    expect(formatPercent(1015n, 1000n)).toBe('+1.50%');
    expect(formatPercent(98580n, 100000n)).toBe('\u22121.42%');
    expect(formatPercent(1000n, 1000n)).toBe('0.00%');
  });

  it('never formats a price with exponent notation', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 30n }), (price) => {
        expect(formatPrice(price)).toMatch(/^\$[\d,]+\.\d+$/);
      }),
    );
  });
});

describe('formatPrice small and rounding cases', () => {
  const e18 = 10n ** 18n;

  it.each([
    [e18, '$1.00'],
    [e18 - 1n, '$1.00'],
    [99_995n * 10n ** 12n, '$0.1'],
    [5n * 10n ** 15n, '$0.005'],
    [5n, '$0.000000000000000005'],
    [10n, '$0.00000000000000001'],
    [0n, '$0.00'],
    [-1n, '$0.00'],
  ])('shows %s as %s', (price, expected) => {
    expect(formatPrice(price)).toBe(expected);
  });
});

describe('formatPercent without a base price', () => {
  it.each([0n, -1n])('shows no change against a base of %s', (before) => {
    expect(formatPercent(5n, before)).toBe('0.00%');
  });
});

describe('parseUnits decimals guard', () => {
  it.each([-1, 1.5, 78, Number.NaN])('rejects the unreadable decimals %s', (decimals) => {
    expect(parseUnits('1', decimals)).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('formatFeeFiat', () => {
  const e18 = 10n ** 18n;

  it('keeps cents from a cent up', () => {
    expect(formatFeeFiat(e18 / 100n)).toBe('$0.01');
    expect(formatFeeFiat(12n * e18 + e18 / 2n)).toBe('$12.50');
  });

  it('shows thousandths below a cent, rounded half up', () => {
    expect(formatFeeFiat(3n * (e18 / 1000n))).toBe('$0.003');
    expect(formatFeeFiat(3n * (e18 / 1000n) + e18 / 2000n)).toBe('$0.004');
    expect(formatFeeFiat(9n * (e18 / 1000n))).toBe('$0.009');
    expect(formatFeeFiat(e18 / 100n - 1n)).toBe('$0.01');
  });

  it('marks a fee too small to show and says zero for zero', () => {
    expect(formatFeeFiat(e18 / 10_000n)).toBe('< $0.001');
    expect(formatFeeFiat(0n)).toBe('$0.00');
  });
});

describe('formatBalance', () => {
  it('shows four places for a coin and pads them, so one balance reads the same everywhere', () => {
    expect(formatBalance(12000000000000000n, 18, 'ETH')).toBe('0.0120');
    expect(formatBalance(10000000000000000n, 18, 'ETH')).toBe('0.0100');
    expect(formatBalance(0n, 18, 'ETH')).toBe('0.0000');
    expect(formatBalance(1234567n * 10n ** 18n, 18, 'ETH')).toBe('1,234,567.0000');
  });

  it('shows two places for a stablecoin', () => {
    expect(formatBalance(1999999n, 6, 'USDC')).toBe('1.99');
    expect(formatBalance(2500000n, 6, 'usdt')).toBe('2.50');
    expect(formatBalance(0n, 18, 'DAI')).toBe('0.00');
  });

  it('rounds down and marks a non-zero amount below the shown precision', () => {
    expect(formatBalance(1999999999999999999n, 18, 'ETH')).toBe('1.9999');
    expect(formatBalance(1n, 18, 'ETH')).toBe('< 0.0001');
    expect(formatBalance(1n, 6, 'USDC')).toBe('< 0.01');
  });

  it('keeps a true minus and works for tokens with few places', () => {
    expect(formatBalance(-50000000000000000n, 18, 'ETH')).toBe('\u22120.0500');
    expect(formatBalance(7n, 0, 'WBTC')).toBe('7.0000');
  });
});
