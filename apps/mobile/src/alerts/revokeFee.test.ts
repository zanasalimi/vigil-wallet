import { revokeFeeText, revokeGas } from './revokeFee';

const gwei = 10n ** 9n;
const ethUsd = 3000n * 10n ** 18n;

describe('revokeFeeText', () => {
  it('prices the ceiling of a revoke in dollars, leading with the fiat', () => {
    // 65,000 gas at (2 x 1 + 1) gwei is 0.000195 ETH, which is $0.585.
    expect(revokeFeeText({ baseFee: gwei, priorityFee: gwei, priceUsdE18: ethUsd })).toBe(
      'about $0.59',
    );
    expect(revokeGas).toBe(65_000n);
  });

  it('says less than a cent for a fee below half a cent', () => {
    expect(revokeFeeText({ baseFee: 1n, priorityFee: 1n, priceUsdE18: ethUsd })).toBe(
      'less than $0.01',
    );
  });

  it('gives the exact coin ceiling when there is no price', () => {
    expect(revokeFeeText({ baseFee: gwei, priorityFee: gwei, priceUsdE18: null })).toBe(
      'up to 0.000195 ETH',
    );
  });
});
