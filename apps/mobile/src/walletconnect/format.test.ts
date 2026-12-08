import { connectedOn, lastUsedAgo, shortAddress, unicodeHost } from './format';

describe('shortAddress', () => {
  it('keeps the first six and last four characters', () => {
    expect(shortAddress('0x52908400098527886E0F7030069857D2E4169EE7')).toBe('0x5290…9EE7');
  });
});

describe('connectedOn', () => {
  it('writes the day and month in English', () => {
    expect(connectedOn(Date.UTC(2026, 11, 8, 12) / 1000)).toBe('Connected 8 Dec');
  });
});

describe('lastUsedAgo', () => {
  const now = 1_800_000_000;
  it.each([
    [now - 20, 'Last used just now'],
    [now - 5 * 60, 'Last used 5 min ago'],
    [now - 2 * 3600, 'Last used 2 h ago'],
    [now - 3 * 86_400, 'Last used 3 d ago'],
  ])('describes %i seconds', (at, text) => {
    expect(lastUsedAgo(at, now)).toBe(text);
  });
});

describe('unicodeHost', () => {
  it('decodes A-labels to the letters they stand for', () => {
    expect(unicodeHost('xn--uniswp-7nf.org')).toBe('uniswаp.org');
  });

  it('leaves plain labels alone and returns the input for a broken label', () => {
    expect(unicodeHost('app.uniswap.org')).toBe('app.uniswap.org');
    expect(unicodeHost('xn--%%.org')).toBe('xn--%%.org');
  });
});
