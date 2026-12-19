import { networkFee } from './feeText';

const e18 = 10n ** 18n;

describe('networkFee', () => {
  it('leads with dollars and keeps the exact ceiling for the details', () => {
    // 0.0000252 ETH at 1,200 dollars is 3.024 cents.
    const fee = networkFee({
      maxFee: 25_200_000_000_000n,
      symbol: 'ETH',
      priceUsdE18: 1200n * e18,
    });
    expect(fee).toEqual({
      headline: 'about $0.03',
      row: 'about $0.03',
      exact: 'up to 0.0000252 ETH',
      rowDetail: 'up to 0.0000252 ETH',
      both: 'about $0.03 (up to 0.0000252 ETH)',
    });
  });

  it('says "less than" for a fee under a cent instead of a rounded zero', () => {
    const fee = networkFee({ maxFee: 1_000_000_000_000n, symbol: 'ETH', priceUsdE18: 1200n * e18 });
    expect(fee.headline).toBe('less than $0.01');
  });

  it('shows only the token amount when there is no price', () => {
    const fee = networkFee({ maxFee: 25_200_000_000_000n, symbol: 'ETH', priceUsdE18: null });
    expect(fee.headline).toBe('up to 0.0000252 ETH');
    expect(fee.both).toBe('up to 0.0000252 ETH');
  });

  it('never shows dollars for a test network', () => {
    const fee = networkFee({
      maxFee: 25_200_000_000_000n,
      symbol: 'ETH',
      priceUsdE18: null,
      testnet: true,
    });
    expect(fee.headline).toBe('a small amount of test ETH');
    expect(fee.row).toBe('test ETH');
    // The review row drops "up to" so the pair stays on one line beside the title.
    expect(fee.rowDetail).toBe('0.0000252 ETH');
    expect(fee.exact).toBe('up to 0.0000252 ETH');
  });

  it('rounds the exact ceiling up to the shown precision, never down', () => {
    const fee = networkFee({ maxFee: 366_572_443_504n, symbol: 'ETH', priceUsdE18: null });
    expect(fee.exact).toBe('up to 0.0000004 ETH');
  });
});
