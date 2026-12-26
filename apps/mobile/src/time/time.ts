const months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const minuteMs = 60_000;
const hourMs = 60 * minuteMs;

// Hermes ships without full Intl on every device, so dates are formatted by hand. The
// month and weekday names are English like the rest of the app copy.
function two(value: number): string {
  return value.toString().padStart(2, '0');
}

export function formatClock(ms: number): string {
  const date = new Date(ms);
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function formatAbsolute(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getDate())} ${months[date.getMonth()] ?? ''}, ${formatClock(ms)}`;
}

export function formatRelative(ms: number, now: number): string {
  const minutes = Math.floor((now - ms) / minuteMs);
  return minutes < 1 ? 'just now' : `${String(minutes)} min ago`;
}

/** How long a gap is, in whole units: "5 min", "3 hours", "52 days". Never shorter than a minute. */
export function formatSpan(elapsedMs: number): string {
  const minutes = Math.max(1, Math.floor(elapsedMs / minuteMs));
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.floor(hours / 24);
  return `${String(days)} ${days === 1 ? 'day' : 'days'}`;
}

/** "2 min ago" under an hour, "8 Dec, 14:02" after. */
export function formatUpdated(ms: number, now: number): string {
  return now - ms < hourMs ? formatRelative(ms, now) : formatAbsolute(ms);
}

function startOfDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function dayLabel(ms: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / (24 * hourMs));
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return formatDayDate(ms);
}

/** "Wed 17 Dec": a date that is always spelled out, for something that has not happened yet. */
export function formatDayDate(ms: number): string {
  const date = new Date(ms);
  return `${weekdays[date.getDay()] ?? ''} ${String(date.getDate())} ${months[date.getMonth()] ?? ''}`;
}

/** "Wed 21:04": the weekday and time for a moment a few days away. */
export function formatWeekdayClock(ms: number): string {
  return `${weekdays[new Date(ms).getDay()] ?? ''} ${formatClock(ms)}`;
}

export interface DayGroup<T> {
  label: string;
  items: T[];
}

/** Groups items already sorted newest first under "Today", "Yesterday" and dated headings. */
export function groupByDay<T extends { atMs: number }>(
  items: readonly T[],
  now: number,
): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const item of items) {
    const label = dayLabel(item.atMs, now);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}
