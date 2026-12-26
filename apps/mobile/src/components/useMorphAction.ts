import { useCallback, useEffect, useRef, useState } from 'react';

import type { MorphPhase } from './MorphButton';

/** `cancelled` is a person's own choice, such as closing a picker: it is neither a result nor a failure. */
export type MorphOutcome = boolean | 'cancelled';

/**
 * Drives a MorphButton. The busy word stays for at least `minBusyMs` so a check that answers at
 * once still reads as a check, and an action that throws counts as a failed one.
 */
export function useMorphAction(minBusyMs: number) {
  const [phase, setPhase] = useState<MorphPhase>('idle');
  const busy = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async (action: () => MorphOutcome | Promise<MorphOutcome>): Promise<MorphOutcome> => {
      if (busy.current) return false;
      busy.current = true;
      setPhase('busy');
      const answer = (async () => {
        try {
          return await action();
        } catch {
          return false as MorphOutcome;
        }
      })();
      const floor = new Promise<void>((resolve) => setTimeout(resolve, minBusyMs));
      const [ok] = await Promise.all([answer, floor]);
      busy.current = false;
      if (mounted.current) setPhase(ok === 'cancelled' ? 'idle' : ok ? 'done' : 'error');
      return ok;
    },
    [minBusyMs],
  );

  const reset = useCallback(() => {
    setPhase('idle');
  }, []);

  return { phase, run, reset };
}
