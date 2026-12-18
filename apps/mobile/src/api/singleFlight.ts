/**
 * Wraps a request so a second identical one, asked while the first is still running, gets the
 * first one's answer instead of sending another. Each request costs the phone a proof of work,
 * and a slow server must not be met with a queue of copies. Once a request ends the next one
 * starts fresh.
 */
export function singleFlight<Args extends unknown[], T>(
  run: (...args: Args) => Promise<T>,
  keyOf: (...args: Args) => string,
): (...args: Args) => Promise<T> {
  const running = new Map<string, Promise<T>>();
  return (...args) => {
    const key = keyOf(...args);
    const joined = running.get(key);
    if (joined !== undefined) return joined;
    const started = run(...args).finally(() => {
      running.delete(key);
    });
    running.set(key, started);
    return started;
  };
}
