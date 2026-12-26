import { useEffect, useState } from 'react';

/** The kit lets the first check land 650 ms after the answer and each next one 480 ms later. */
export const firstCheckMs = 650;
export const checkStepMs = 480;

export interface RevealedChecksOptions {
  /** The answer is in; lines are shown one after another from here. */
  resolved: boolean;
  total: number;
  reduced?: boolean;
}

/**
 * How many check lines have landed. The answer is known all at once; the pacing is only so each
 * line is seen arriving, so reduced motion shows them together.
 */
export function useRevealedChecks({
  resolved,
  total,
  reduced = false,
}: RevealedChecksOptions): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!resolved) {
      setCount(0);
      return undefined;
    }
    if (reduced) {
      setCount(total);
      return undefined;
    }
    const timers = Array.from({ length: total }, (_, index) =>
      setTimeout(
        () => {
          setCount(index + 1);
        },
        firstCheckMs + index * checkStepMs,
      ),
    );
    return () => {
      timers.forEach(clearTimeout);
    };
  }, [resolved, total, reduced]);

  return resolved && reduced ? total : count;
}
