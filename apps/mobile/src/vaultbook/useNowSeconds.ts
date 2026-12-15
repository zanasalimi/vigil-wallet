import { useEffect, useState } from 'react';

const tickMs = 30_000;

/** Unix seconds, refreshed often enough that a countdown shown in minutes stays right. */
export function useNowSeconds(nowMs: () => number): number {
  const [now, setNow] = useState(() => Math.floor(nowMs() / 1000));
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Math.floor(nowMs() / 1000));
    }, tickMs);
    return () => {
      clearInterval(timer);
    };
  }, [nowMs]);
  return now;
}
