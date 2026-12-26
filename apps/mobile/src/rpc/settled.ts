export const settlePauseMs = 3_000;
const retries = 3;

export type Sleep = (ms: number) => Promise<void>;

export const timerSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Looks again after a pause while a read has no answer. A public node can turn bursts away for
 * longer than a single request waits, and with two sources there is often no other one to ask.
 * Every look is the same read with the same rules, so a failure that lasts stays no answer.
 * `worthAnother` ends it early when nobody would be left to use a later answer.
 */
export async function settled<T>(
  sleep: Sleep,
  read: () => Promise<T | null>,
  worthAnother: () => boolean = () => true,
): Promise<T | null> {
  let value = await read();
  for (let retry = 0; retry < retries && value === null && worthAnother(); retry += 1) {
    await sleep(settlePauseMs);
    value = await read();
  }
  return value;
}
