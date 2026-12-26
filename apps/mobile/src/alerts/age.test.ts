import { shortAge, withAge } from './age';

const now = 10 * 24 * 3_600_000;

describe('shortAge', () => {
  it.each([
    [0, 'now'],
    [59_000, 'now'],
    [120_000, '2m'],
    [59 * 60_000, '59m'],
    [3_600_000, '1h'],
    [16 * 3_600_000, '16h'],
    [24 * 3_600_000, '1d'],
    [3 * 24 * 3_600_000, '3d'],
  ])('writes %i ms ago as %s', (elapsed, text) => {
    expect(shortAge(now - elapsed, now)).toBe(text);
  });

  it('never goes negative when the clock moved back', () => {
    expect(shortAge(now + 5_000, now)).toBe('now');
  });
});

describe('withAge', () => {
  it('keeps the dot and the age together so only the line before them can wrap', () => {
    expect(withAge('To 0x1234\u2026abcd', '3d')).toBe('To 0x1234\u2026abcd \u00b7\u00a03d');
    expect(withAge('x', '3d')).not.toContain('\u00b7 ');
  });
});
