export interface ClockReading {
  /** Wall clock, milliseconds since the epoch. The user can change it. */
  wallMs: number;
  /** Boot-relative clock that only moves forward. */
  monotonicMs: number;
}

/**
 * Both clocks are checked and the larger elapsed time wins, so setting the phone's date back
 * cannot keep the wallet open.
 */
export function shouldLockOnReturn(
  leftAt: ClockReading,
  now: ClockReading,
  delayMs: number,
): boolean {
  if (delayMs === 0) return true;
  const elapsed = Math.max(now.wallMs - leftAt.wallMs, now.monotonicMs - leftAt.monotonicMs);
  return elapsed >= delayMs;
}

const hourMs = 3_600_000;

/** `m:ss`, or `h:mm:ss` from one hour up. Rounds up so the countdown never shows zero early. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  if (ms >= hourMs) return `${String(hours)}:${String(minutes).padStart(2, '0')}:${seconds}`;
  return `${String(Math.floor(total / 60))}:${seconds}`;
}
