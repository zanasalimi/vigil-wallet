import { agoWords, shortAddress, unicodeHost } from './format';

describe('shortAddress', () => {
  it('keeps the first six and last four characters', () => {
    expect(shortAddress('0x52908400098527886E0F7030069857D2E4169EE7')).toBe('0x5290…9EE7');
  });
});

describe('agoWords', () => {
  const now = 1_800_000_000;
  it.each([
    [now - 20, 'just now'],
    [now - 5 * 60, '5 min ago'],
    [now - 3600, '1 hour ago'],
    [now - 2 * 3600, '2 hours ago'],
    [now - 86_400, '1 day ago'],
    [now - 2 * 86_400, '2 days ago'],
    [now - 21 * 86_400, '3 weeks ago'],
    [now - 70 * 86_400, '2 months ago'],
  ])('describes %i seconds', (at, text) => {
    expect(agoWords(at, now)).toBe(text);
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
