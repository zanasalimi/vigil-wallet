import { useEffect, useState } from 'react';

import { nextPhaseIn, phaseAt, slowOpTimeouts, type SlowOpPhase } from './slowOp';

export interface SlowOpOptions {
  /** True from the moment the action starts until it settles. */
  running: boolean;
  /** Budget before a plain error, from `slowOpTimeouts`. */
  timeoutMs?: number;
  /** Change this to restart the ladder, for example after the user chose to keep waiting. */
  attempt?: number;
}

/**
 * The phase of a slow action. Every screen reads this instead of building timers, so a wait
 * looks and sounds the same everywhere.
 */
export function useSlowOp({
  running,
  timeoutMs = slowOpTimeouts.standard,
  attempt = 0,
}: SlowOpOptions): SlowOpPhase {
  const [phase, setPhase] = useState<SlowOpPhase>(running ? 'quick' : 'idle');

  useEffect(() => {
    if (!running) {
      setPhase('idle');
      return;
    }
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      const elapsed = Date.now() - started;
      setPhase(phaseAt(elapsed, timeoutMs));
      const wait = nextPhaseIn(elapsed, timeoutMs);
      if (wait !== null) timer = setTimeout(tick, wait);
    };
    setPhase('quick');
    const first = nextPhaseIn(0, timeoutMs);
    if (first !== null) timer = setTimeout(tick, first);
    return () => {
      if (timer !== null) clearTimeout(timer);
    };
  }, [running, timeoutMs, attempt]);

  return running ? phase : 'idle';
}
