import { formatCountdown } from './format';

describe('formatCountdown', () => {
  it.each([
    [0, 'under a minute'],
    [59, 'under a minute'],
    [60, '1 min'],
    [3_599, '59 min'],
    [3_600, '1 h'],
    [3_660, '1 h 1 min'],
    [86_399, '23 h 59 min'],
    [86_400, '1 d'],
    [172_800 - 3_600, '1 d 23 h'],
  ])('writes %i seconds as %s', (seconds, text) => {
    expect(formatCountdown(seconds)).toBe(text);
  });

  it('never goes below zero', () => {
    expect(formatCountdown(-5)).toBe('under a minute');
  });
});
