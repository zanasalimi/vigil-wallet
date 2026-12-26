export interface Gate {
  run<T>(task: () => Promise<T>): Promise<T>;
}

/** Lets at most `limit` tasks run at once; the rest wait their turn in arrival order. */
export function createGate(limit: number): Gate {
  let active = 0;
  const waiting: (() => void)[] = [];

  function release(): void {
    const next = waiting.shift();
    if (next === undefined) active -= 1;
    else next();
  }

  return {
    async run(task) {
      if (active < limit) active += 1;
      else await new Promise<void>((resolve) => waiting.push(resolve));
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}

// The launch scan fires a request per position and chain. The server rate-limits a burst, so
// every controller of one backend, padding scans included, shares this small window.
const concurrentRequests = 2;
const gates = new WeakMap<object, Gate>();

/** The gate shared by every caller of the same backend function. */
export function gateFor(backend: object): Gate {
  const existing = gates.get(backend);
  if (existing !== undefined) return existing;
  const created = createGate(concurrentRequests);
  gates.set(backend, created);
  return created;
}
