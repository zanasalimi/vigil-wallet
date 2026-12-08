import { maxSendable, validateAmount } from './amount';

const base = {
  decimals: 18,
  balance: 2n * 10n ** 18n,
  nativeBalance: 2n * 10n ** 18n,
  maxFee: 10n ** 15n,
  isNative: true,
};

describe('validateAmount', () => {
  it('is empty before anything is typed', () => {
    expect(validateAmount({ ...base, text: '' })).toEqual({ kind: 'empty' });
  });

  it('accepts an amount within balance and fee', () => {
    expect(validateAmount({ ...base, text: '1.5' })).toEqual({
      kind: 'ok',
      value: 15n * 10n ** 17n,
    });
  });

  it('keeps Review off for zero', () => {
    expect(validateAmount({ ...base, text: '0' })).toEqual({ kind: 'zero' });
    expect(validateAmount({ ...base, text: '0.000' })).toEqual({ kind: 'zero' });
  });

  it('reports typed text that is not a number', () => {
    expect(validateAmount({ ...base, text: '1e3' })).toEqual({ kind: 'invalid' });
  });

  it('reports extra decimals with the token precision', () => {
    expect(validateAmount({ ...base, decimals: 6, text: '1.0000001' })).toEqual({
      kind: 'too-many-decimals',
      places: 6,
    });
  });

  it('reports an amount above the balance', () => {
    expect(validateAmount({ ...base, text: '2.5' })).toEqual({ kind: 'over-balance' });
  });

  it('reports the exact native shortfall when amount plus fee exceeds the balance', () => {
    expect(validateAmount({ ...base, text: '2' })).toEqual({
      kind: 'fee-shortfall',
      missing: 10n ** 15n,
    });
  });

  it('reports a fee shortfall for a token send when there is not enough native balance', () => {
    expect(
      validateAmount({
        ...base,
        isNative: false,
        decimals: 6,
        balance: 5_000_000n,
        nativeBalance: 10n ** 14n,
        text: '1',
      }),
    ).toEqual({ kind: 'fee-shortfall', missing: 10n ** 15n - 10n ** 14n });
  });
});

describe('maxSendable', () => {
  it('subtracts the fee from a native balance', () => {
    expect(maxSendable({ isNative: true, balance: 100n, maxFee: 30n })).toEqual({
      kind: 'ok',
      value: 70n,
    });
  });

  it('is unavailable when the fee eats the whole native balance', () => {
    expect(maxSendable({ isNative: true, balance: 30n, maxFee: 30n })).toEqual({
      kind: 'no-fee-cover',
    });
    expect(maxSendable({ isNative: true, balance: 10n, maxFee: 30n })).toEqual({
      kind: 'no-fee-cover',
    });
  });

  it('takes the whole balance of a token', () => {
    expect(maxSendable({ isNative: false, balance: 100n, maxFee: 30n })).toEqual({
      kind: 'ok',
      value: 100n,
    });
  });
});

describe('validateAmount boundaries', () => {
  it('treats whitespace only as empty', () => {
    expect(validateAmount({ ...base, text: '  \t' })).toEqual({ kind: 'empty' });
  });

  it('accepts a native amount that leaves exactly the fee', () => {
    const exact = { ...base, balance: 10n ** 18n, nativeBalance: 10n ** 18n + base.maxFee };
    expect(validateAmount({ ...exact, text: '1' })).toEqual({ kind: 'ok', value: 10n ** 18n });
  });

  it('reports a shortfall of one wei when the fee cannot be covered', () => {
    const short = { ...base, balance: 10n ** 18n, nativeBalance: 10n ** 18n + base.maxFee - 1n };
    expect(validateAmount({ ...short, text: '1' })).toEqual({ kind: 'fee-shortfall', missing: 1n });
  });
});
