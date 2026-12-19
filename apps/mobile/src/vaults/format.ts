const minute = 60;
const hour = 3_600;
const day = 86_400;

/** Two units at most, rounded down, so a countdown never promises an earlier time. */
export function formatCountdown(seconds: number): string {
  if (seconds < minute) return 'under a minute';
  const days = Math.floor(seconds / day);
  const hours = Math.floor((seconds % day) / hour);
  const minutes = Math.floor((seconds % hour) / minute);
  if (days > 0) return hours > 0 ? `${String(days)} d ${String(hours)} h` : `${String(days)} d`;
  if (hours > 0) {
    return minutes > 0 ? `${String(hours)} h ${String(minutes)} min` : `${String(hours)} h`;
  }
  return `${String(minutes)} min`;
}

/** One unit, rounded down: whole hours from one hour up (a vault wait is two days), else minutes. */
export function formatTimeLeft(seconds: number): string {
  if (seconds < minute) return 'under a minute';
  if (seconds < hour) return `${String(Math.floor(seconds / minute))}m`;
  return `${String(Math.floor(seconds / hour))}h`;
}
