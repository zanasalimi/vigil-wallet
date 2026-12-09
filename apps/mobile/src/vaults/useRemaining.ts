import { useEffect, useState } from 'react';

/** Milliseconds left until a deadline, refreshed each second; calls `onDue` once it passes. */
export function useRemaining(
  deadlineMs: number | null,
  nowMs: () => number,
  onDue: () => void,
): number {
  const [now, setNow] = useState(nowMs());
  useEffect(() => {
    if (deadlineMs === null) return undefined;
    setNow(nowMs());
    const timer = setInterval(() => {
      const current = nowMs();
      setNow(current);
      if (current >= deadlineMs) onDue();
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [deadlineMs, nowMs, onDue]);
  return deadlineMs === null ? 0 : Math.max(0, deadlineMs - now);
}
