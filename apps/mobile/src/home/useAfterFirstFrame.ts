import { useEffect, useState } from 'react';

/** False for the first frame, true from the next one, so the first paint carries only what it needs. */
export function useAfterFirstFrame(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setReady(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  return ready;
}
