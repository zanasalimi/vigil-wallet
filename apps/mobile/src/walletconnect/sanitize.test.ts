import { sanitizeDappText } from './sanitize';

describe('sanitizeDappText', () => {
  it('keeps ordinary text unchanged', () => {
    expect(sanitizeDappText('Uniswap Interface', 40)).toBe('Uniswap Interface');
  });

  it('removes control, bidi and zero-width characters', () => {
    const hostile = [
      'Pay',
      String.fromCharCode(0),
      'ment',
      String.fromCharCode(0x202e),
      'reversed',
      String.fromCharCode(0x200b),
      'x',
      String.fromCharCode(0x2066),
      'y',
    ].join('');
    expect(sanitizeDappText(hostile, 40)).toBe('Paymentreversedxy');
  });

  it('turns line breaks and runs of spaces into single spaces', () => {
    expect(sanitizeDappText('a\n\n b\t\tc', 40)).toBe('a b c');
  });

  it('cuts to the limit without splitting a surrogate pair and marks the cut', () => {
    expect(sanitizeDappText('abcdef', 4)).toBe('abc…');
    expect(sanitizeDappText('ab😀😀', 3)).toBe('ab…');
  });

  it('trims the ends', () => {
    expect(sanitizeDappText('  hi  ', 10)).toBe('hi');
  });
});
