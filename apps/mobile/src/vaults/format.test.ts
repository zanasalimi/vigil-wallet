import { formatCountdown, formatTimeLeft } from './format';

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

describe('formatTimeLeft', () => {
  it.each([
    [0, 'under a minute'],
    [59, 'under a minute'],
    [60, '1m'],
    [3_599, '59m'],
    [3_600, '1h'],
    [3_659, '1h'],
    [113_472, '31h'],
    [86_400, '24h'],
    [172_799, '47h'],
    [172_800, '48h'],
    [259_200, '72h'],
  ])('writes %i seconds as %s', (seconds, text) => {
    expect(formatTimeLeft(seconds)).toBe(text);
  });

  it('never goes below zero', () => {
    expect(formatTimeLeft(-5)).toBe('under a minute');
  });
});
