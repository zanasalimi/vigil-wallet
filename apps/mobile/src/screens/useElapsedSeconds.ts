import { useEffect, useState } from 'react';

const secondMs = 1000;

const elapsed = (sinceMs: number, nowMs: () => number) =>
  Math.max(0, Math.floor((nowMs() - sinceMs) / secondMs));

/**
 * Whole seconds since `sinceMs`, ticking once a second. The count lives with the one component that
 * shows it, so a tick re-renders that line and not the list around it.
 */
export function useElapsedSeconds(sinceMs: number, nowMs: () => number): number {
  const [seconds, setSeconds] = useState(() => elapsed(sinceMs, nowMs));
  useEffect(() => {
    const timer = setInterval(() => {
      setSeconds(elapsed(sinceMs, nowMs));
    }, secondMs);
    return () => {
      clearInterval(timer);
    };
  }, [sinceMs, nowMs]);
  return seconds;
}
