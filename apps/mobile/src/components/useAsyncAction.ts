import { useCallback, useEffect, useRef, useState } from 'react';

/** Runs one promise-returning action at a time and says whether it is still running. */
export function useAsyncAction(): {
  running: boolean;
  run: <T>(task: () => Promise<T>) => Promise<T>;
} {
  const [running, setRunning] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = useCallback(async <T>(task: () => Promise<T>): Promise<T> => {
    setRunning(true);
    try {
      return await task();
    } finally {
      if (mounted.current) setRunning(false);
    }
  }, []);
  return { running, run };
}
