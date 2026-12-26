/**
 * The camera prompt, a file picker, the share sheet and the system browser all take the app to
 * the background for a moment the person asked for. That trip must not count toward auto-lock,
 * or Vigil would lock itself in the middle of what they are doing.
 */
const afterMs = 1_500;

let open = 0;
let endedAt = Number.NEGATIVE_INFINITY;

/** Runs something that hands the screen to the system and remembers the trip was a system one. */
export async function withSystemUi<T>(run: () => Promise<T>): Promise<T> {
  open += 1;
  try {
    return await run();
  } finally {
    open -= 1;
    endedAt = Date.now();
  }
}

/** True while system UI is up, and for a moment after the call that opened it returns. */
export function systemUiOpen(): boolean {
  return open > 0 || Date.now() - endedAt < afterMs;
}
