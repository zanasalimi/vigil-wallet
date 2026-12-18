import { useEffect, useState } from 'react';

const defaultTickMs = 30_000;

/** Unix seconds, refreshed every 30 s unless a countdown that shows seconds asks for faster. */
export function useNowSeconds(nowMs: () => number, tickMs: number = defaultTickMs): number {
  const [now, setNow] = useState(() => Math.floor(nowMs() / 1000));
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Math.floor(nowMs() / 1000));
    }, tickMs);
    return () => {
      clearInterval(timer);
    };
  }, [nowMs, tickMs]);
  return now;
}
