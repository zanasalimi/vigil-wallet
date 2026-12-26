import type { PriceSnapshot } from '../prices/prices';
import { atRiskFiat } from './atRiskFiat';

const usdc = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const;
const prices: PriceSnapshot = {
  asOfMs: 1_000,
  entries: [{ chainId: 1, token: usdc, usdE18: 10n ** 18n, usd24hAgoE18: null }],
};

describe('atRiskFiat', () => {
  it('values the exposed amount at the cached price', () => {
    expect(
      atRiskFiat({
        exposed: 2_950_000_000n,
        decimals: 6,
        chainId: 1,
        token: usdc,
        prices,
        mode: 'mainnet',
        nowMs: 1_000,
      }),
    ).toBe('$2,950.00');
  });

  it('has no figure on a test network', () => {
    expect(
      atRiskFiat({
        exposed: 5n,
        decimals: 6,
        chainId: 1,
        token: usdc,
        prices,
        mode: 'testnet',
        nowMs: 1_000,
      }),
    ).toBeNull();
  });

  it('has no figure without a price, an amount or readable decimals', () => {
    const base = { decimals: 6, chainId: 1, token: usdc, mode: 'mainnet', nowMs: 1_000 } as const;
    expect(atRiskFiat({ ...base, exposed: 5n, prices: null })).toBeNull();
    expect(atRiskFiat({ ...base, exposed: null, prices })).toBeNull();
    expect(atRiskFiat({ ...base, exposed: 5n, decimals: null, prices })).toBeNull();
    expect(atRiskFiat({ ...base, exposed: 5n, prices, chainId: 8453 })).toBeNull();
  });
});
