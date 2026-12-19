import { activityCopy } from './activity';

describe('pendingFor', () => {
  it.each([
    [0, 'Pending 0 s'],
    [59, 'Pending 59 s'],
    [60, 'Pending 1 min'],
    [119, 'Pending 1 min'],
    [3599, 'Pending 59 min'],
    [3600, 'Pending 1 h 0 min'],
    [3600 + 25 * 60 + 59, 'Pending 1 h 25 min'],
    [26 * 3600, 'Pending 26 h 0 min'],
  ])('reads %i seconds as "%s"', (seconds, text) => {
    expect(activityCopy.pendingFor(seconds)).toBe(text);
  });

  it('adds the fee note only when the fee is known to be low', () => {
    expect(activityCopy.pendingFor(42, true)).toBe('Pending 42 s \u00b7 fee is low right now');
    expect(activityCopy.pendingFor(42, false)).toBe('Pending 42 s');
  });
});
