import {
  dayLabel,
  formatAbsolute,
  formatClock,
  formatDayDate,
  formatWeekdayClock,
  formatRelative,
  formatSpan,
  formatUpdated,
  groupByDay,
} from './time';

const local = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  new Date(year, month - 1, day, hour, minute).getTime();

describe('formatDayDate', () => {
  it('names the weekday, day and month, and never says today', () => {
    expect(formatDayDate(local(2026, 12, 17, 21, 4))).toBe('Thu 17 Dec');
    expect(formatDayDate(local(2026, 12, 8, 1))).toBe('Tue 8 Dec');
  });
});

describe('formatWeekdayClock', () => {
  it('gives the weekday and the clock for a moment within a week', () => {
    expect(formatWeekdayClock(local(2026, 12, 17, 21, 4))).toBe('Thu 21:04');
  });
});

describe('time formatting', () => {
  const now = local(2026, 12, 8, 14, 30);

  it('formats a clock time with a leading zero', () => {
    expect(formatClock(local(2026, 12, 8, 9, 5))).toBe('09:05');
  });

  it('formats an absolute date and time', () => {
    expect(formatAbsolute(local(2026, 12, 8, 14, 2))).toBe('8 Dec, 14:02');
  });

  it('formats relative time under an hour', () => {
    expect(formatRelative(now - 20_000, now)).toBe('just now');
    expect(formatRelative(now - 2 * 60_000, now)).toBe('2 min ago');
    expect(formatRelative(now - 59 * 60_000, now)).toBe('59 min ago');
  });

  it('switches to the absolute form after an hour', () => {
    expect(formatUpdated(now - 60 * 60_000, now)).toBe(formatAbsolute(now - 60 * 60_000));
    expect(formatUpdated(now - 5 * 60_000, now)).toBe('5 min ago');
  });

  it('labels days', () => {
    expect(dayLabel(local(2026, 12, 8, 1), now)).toBe('Today');
    expect(dayLabel(local(2026, 12, 7, 23), now)).toBe('Yesterday');
    expect(dayLabel(local(2026, 12, 3, 10), now)).toBe('Thu 3 Dec');
  });

  it('groups entries by day keeping their order', () => {
    const items = [
      { id: 'a', atMs: local(2026, 12, 8, 13) },
      { id: 'b', atMs: local(2026, 12, 8, 9) },
      { id: 'c', atMs: local(2026, 12, 7, 20) },
    ];
    expect(
      groupByDay(items, now).map((group) => [group.label, group.items.map((item) => item.id)]),
    ).toEqual([
      ['Today', ['a', 'b']],
      ['Yesterday', ['c']],
    ]);
  });
});

describe('formatSpan', () => {
  it.each([
    [0, '1 min'],
    [59_000, '1 min'],
    [5 * 60_000, '5 min'],
    [59 * 60_000 + 59_000, '59 min'],
    [60 * 60_000, '1 hour'],
    [3 * 3_600_000 + 59 * 60_000, '3 hours'],
    [24 * 3_600_000, '1 day'],
    [76_254 * 60_000, '52 days'],
  ])('writes %i ms as %s', (elapsed, text) => {
    expect(formatSpan(elapsed)).toBe(text);
  });
});
