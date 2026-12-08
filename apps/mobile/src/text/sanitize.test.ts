import fc from 'fast-check';

import {
  confusableSkeleton,
  looksLikeSpam,
  sanitizeName,
  sanitizeSymbol,
  type Sanitized,
} from './sanitize';

describe('sanitizeName and sanitizeSymbol', () => {
  it('leaves ordinary text alone', () => {
    expect(sanitizeName('USD Coin')).toEqual<Sanitized>({
      text: 'USD Coin',
      revealed: false,
      truncated: false,
    });
  });

  it('normalises to NFC', () => {
    expect(sanitizeName('e\u0301').text).toBe('\u00e9');
  });

  it('shows bidi overrides, isolates, zero-width and control characters as visible tokens', () => {
    expect(sanitizeName('A\u202EB').text).toBe('A\u27e8U+202E\u27e9B');
    expect(sanitizeName('A\u2066B\u2069').text).toBe('A\u27e8U+2066\u27e9B\u27e8U+2069\u27e9');
    expect(sanitizeName('U\u200BS\u200CD\u200D\u2060\uFEFF').revealed).toBe(true);
    expect(sanitizeName('a\u0007b').text).toBe('a\u27e8U+0007\u27e9b');
    expect(sanitizeName('a\u0085b').text).toBe('a\u27e8U+0085\u27e9b');
    expect(sanitizeName('a\nb').text).toBe('a\u27e8U+000A\u27e9b');
  });

  it('caps a symbol at 12 and a name at 32 clusters with an ellipsis', () => {
    const symbol = sanitizeSymbol('ABCDEFGHIJKLMNOP');
    expect(symbol).toEqual<Sanitized>({
      text: 'ABCDEFGHIJKL\u2026',
      revealed: false,
      truncated: true,
    });
    const name = sanitizeName('x'.repeat(40));
    expect(name.text).toBe(`${'x'.repeat(32)}\u2026`);
    expect(sanitizeName('x'.repeat(32)).truncated).toBe(false);
  });

  it('counts a letter with combining marks as one cluster', () => {
    const text = 'e\u0301'.repeat(12);
    expect(sanitizeSymbol(text).truncated).toBe(false);
  });

  it('never returns raw control, bidi or zero-width characters for any input', () => {
    const forbidden = /[\p{Cc}\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u;
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 80 }), (raw) => {
        const out = sanitizeName(raw);
        expect(forbidden.test(out.text)).toBe(false);
        expect(Array.from(out.text).length).toBeLessThanOrEqual(32 * 12);
      }),
    );
  });

  it('is idempotent on its own output', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme-composite', maxLength: 40 }), (raw) => {
        const once = sanitizeName(raw);
        if (once.truncated) return;
        expect(sanitizeName(once.text).text).toBe(once.text);
      }),
    );
  });
});

describe('confusableSkeleton', () => {
  it('folds lookalike letters to the same skeleton', () => {
    expect(confusableSkeleton('USDC')).toBe(confusableSkeleton('U\u0405D\u0421'));
    expect(confusableSkeleton('USDC')).toBe(confusableSkeleton('usdc'));
    expect(confusableSkeleton('PAYPAL')).toBe(confusableSkeleton('PayPaI'));
    expect(confusableSkeleton('DAI')).not.toBe(confusableSkeleton('USDC'));
  });

  it('ignores zero-width characters and accents', () => {
    expect(confusableSkeleton('US\u200BDC')).toBe(confusableSkeleton('USDC'));
    expect(confusableSkeleton('US\u00d0C')).not.toBe('');
  });
});

describe('looksLikeSpam', () => {
  it.each([
    'visit-claim.xyz',
    'https://free.example',
    'www.rewards',
    'Claim 1000 USDT',
    'ETH Reward',
    'Airdrop',
    'uniswap.org',
    'VISIT us',
    'cla\u200Bim now',
  ])('flags %s', (name) => {
    expect(looksLikeSpam(name)).toBe(true);
  });

  it.each(['USD Coin', 'Wrapped Ether', 'Arbitrum', 'ARB', 'Dai Stablecoin', 'Maker'])(
    'does not flag %s',
    (name) => {
      expect(looksLikeSpam(name)).toBe(false);
    },
  );
});
