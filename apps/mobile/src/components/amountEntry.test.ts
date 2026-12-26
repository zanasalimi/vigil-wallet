import { displayAmount, pressKey } from './amountEntry';

describe('pressKey', () => {
  it('starts from nothing and replaces a lone zero', () => {
    expect(pressKey('', '5', 18)).toEqual({ text: '5', rejected: false });
    expect(pressKey('0', '5', 18)).toEqual({ text: '5', rejected: false });
    expect(pressKey('0', '0', 18)).toEqual({ text: '0', rejected: false });
  });

  it('turns a leading point into 0.', () => {
    expect(pressKey('', '.', 18)).toEqual({ text: '0.', rejected: false });
  });

  it('accepts one point only and none for a token without decimals', () => {
    expect(pressKey('1.5', '.', 18).rejected).toBe(true);
    expect(pressKey('12', '.', 0).rejected).toBe(true);
  });

  it('stops at the number of decimal places the token has', () => {
    expect(pressKey('1.12', '3', 2)).toEqual({ text: '1.12', rejected: true });
    expect(pressKey('1.1', '2', 2)).toEqual({ text: '1.12', rejected: false });
  });

  it('caps the length so the number cannot grow without end', () => {
    const long = '1'.repeat(24);
    expect(pressKey(long, '1', 18).rejected).toBe(true);
  });

  it('deletes from the end and rejects a delete on nothing', () => {
    expect(pressKey('12.5', 'del', 18)).toEqual({ text: '12.', rejected: false });
    expect(pressKey('7', 'del', 18)).toEqual({ text: '', rejected: false });
    expect(pressKey('', 'del', 18)).toEqual({ text: '', rejected: true });
  });
});

describe('displayAmount', () => {
  it('groups thousands and keeps what was typed after the point', () => {
    expect(displayAmount('1234567.80')).toBe('1,234,567.80');
    expect(displayAmount('12.')).toBe('12.');
    expect(displayAmount('')).toBe('');
  });
});
