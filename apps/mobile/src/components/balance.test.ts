import fc from 'fast-check';

import { splitBalance } from './balance';

describe('splitBalance', () => {
  it('sets the dollar sign and the cents apart from the whole amount', () => {
    expect(splitBalance('$12,480.32')).toEqual({ symbol: '$', whole: '12,480', fraction: '.32' });
  });

  it('keeps the unit with the fraction on a native balance', () => {
    expect(splitBalance('0.0123 ETH')).toEqual({ symbol: '', whole: '0', fraction: '.0123 ETH' });
  });

  it('has no fraction when there is no decimal point', () => {
    expect(splitBalance('$8')).toEqual({ symbol: '$', whole: '8', fraction: '' });
    expect(splitBalance('Price unavailable')).toEqual({
      symbol: 'Price unavailable',
      whole: '',
      fraction: '',
    });
  });

  it('keeps a minus sign with the symbol', () => {
    expect(splitBalance('−$4.50').symbol).toBe('−$');
  });

  it('always joins back to the exact text', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const { symbol, whole, fraction } = splitBalance(text);
        expect(symbol + whole + fraction).toBe(text);
      }),
    );
  });
});
