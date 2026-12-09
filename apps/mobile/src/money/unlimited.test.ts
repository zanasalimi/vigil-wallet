import { isUnlimitedAmount, unlimitedFloor } from './unlimited';

describe('isUnlimitedAmount', () => {
  it('starts at 2^128, the core rule', () => {
    expect(unlimitedFloor).toBe(2n ** 128n);
    expect(isUnlimitedAmount(2n ** 128n)).toBe(true);
    expect(isUnlimitedAmount(2n ** 128n - 1n)).toBe(false);
  });

  it('counts the widest amount', () => {
    expect(isUnlimitedAmount(2n ** 256n - 1n)).toBe(true);
  });

  it('does not count zero or an ordinary amount', () => {
    expect(isUnlimitedAmount(0n)).toBe(false);
    expect(isUnlimitedAmount(1_000_000n)).toBe(false);
  });
});
