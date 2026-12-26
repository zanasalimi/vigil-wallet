const minuteMs = 60_000;
const hourMs = 60 * minuteMs;
const dayMs = 24 * hourMs;

/** How long ago, in the one or two characters an alert card has room for: now, 2m, 1h, 3d. */
export function shortAge(thenMs: number, nowMs: number): string {
  const elapsed = Math.max(0, nowMs - thenMs);
  if (elapsed < minuteMs) return 'now';
  if (elapsed < hourMs) return `${String(Math.floor(elapsed / minuteMs))}m`;
  if (elapsed < dayMs) return `${String(Math.floor(elapsed / hourMs))}h`;
  return `${String(Math.floor(elapsed / dayMs))}d`;
}

/** A line with its age after a dot. The dot and the age never part, so a wrapped line does not strand "3d". */
export const withAge = (line: string, age: string): string => `${line} \u00b7\u00a0${age}`;
