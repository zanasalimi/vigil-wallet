export type SlowOpPhase = 'idle' | 'quick' | 'working' | 'explain' | 'stuck' | 'timeout';

/** Time budgets by kind of operation; the default is for anything a screen does not name. */
export const slowOpTimeouts = {
  standard: 15000,
  chainRead: 30000,
  walletConnect: 30000,
} as const;

// The ladder from the product spec: nothing for 300 ms, then in-place feedback, then words,
// then next steps, then a plain error.
export const workingAfterMs = 300;
export const explainAfterMs = 2000;
export const stuckAfterMs = 10000;

/** The phase of an operation that has been running for `elapsedMs`. */
export function phaseAt(elapsedMs: number, timeoutMs: number): Exclude<SlowOpPhase, 'idle'> {
  if (elapsedMs >= timeoutMs) return 'timeout';
  if (elapsedMs >= stuckAfterMs) return 'stuck';
  if (elapsedMs >= explainAfterMs) return 'explain';
  if (elapsedMs >= workingAfterMs) return 'working';
  return 'quick';
}

/** Delay until the next phase begins, or null once the ladder has run out. */
export function nextPhaseIn(elapsedMs: number, timeoutMs: number): number | null {
  const marks = [workingAfterMs, explainAfterMs, stuckAfterMs, timeoutMs];
  const next = marks.find((mark) => mark > elapsedMs);
  return next === undefined ? null : next - elapsedMs;
}
