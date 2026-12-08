import { formatCountdown, shouldLockOnReturn } from './autoLock';

const minute = 60_000;
const mark = { wallMs: 1_000_000, monotonicMs: 5_000 };

describe('shouldLockOnReturn', () => {
  it('locks on every background when the delay is zero', () => {
    expect(shouldLockOnReturn(mark, { wallMs: 1_000_000, monotonicMs: 5_000 }, 0)).toBe(true);
  });

  it('stays open under the delay', () => {
    expect(
      shouldLockOnReturn(
        mark,
        { wallMs: mark.wallMs + minute - 1, monotonicMs: mark.monotonicMs + minute - 1 },
        minute,
      ),
    ).toBe(false);
  });

  it('locks at the delay', () => {
    expect(
      shouldLockOnReturn(
        mark,
        { wallMs: mark.wallMs + minute, monotonicMs: mark.monotonicMs + minute },
        minute,
      ),
    ).toBe(true);
  });

  it('locks when only the wall clock passed the delay', () => {
    expect(
      shouldLockOnReturn(
        mark,
        { wallMs: mark.wallMs + minute, monotonicMs: mark.monotonicMs },
        minute,
      ),
    ).toBe(true);
  });

  it('locks when only the monotonic clock passed the delay', () => {
    expect(
      shouldLockOnReturn(
        mark,
        { wallMs: mark.wallMs, monotonicMs: mark.monotonicMs + minute },
        minute,
      ),
    ).toBe(true);
  });

  it('is not fooled by a wall clock set back', () => {
    expect(
      shouldLockOnReturn(
        mark,
        { wallMs: mark.wallMs - 10 * minute, monotonicMs: mark.monotonicMs + 5 * minute },
        minute,
      ),
    ).toBe(true);
  });
});

describe('formatCountdown', () => {
  it.each([
    [0, '0:00'],
    [1, '0:01'],
    [30_000, '0:30'],
    [299_001, '5:00'],
    [299_000, '4:59'],
    [3_599_000, '59:59'],
    [3_600_000, '1:00:00'],
    [3_661_000, '1:01:01'],
  ])('shows %i ms as %s', (ms, text) => {
    expect(formatCountdown(ms)).toBe(text);
  });

  it('never shows a negative time', () => {
    expect(formatCountdown(-5)).toBe('0:00');
  });
});
