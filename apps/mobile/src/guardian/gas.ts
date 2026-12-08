export type GasStatus =
  | { kind: 'ok' }
  | { kind: 'low'; stops: number }
  /** Not enough for even one stop. */
  | { kind: 'none' }
  /** The balance or the price could not be read, so nothing is claimed either way. */
  | { kind: 'unknown' };

/** The core prices three stops as `floor`, so one stop costs a third of it. */
const stopsInFloor = 3n;

/**
 * How many stops the balance covers, judged against the core's floor for three of them at the
 * fee cap the next stop would use. The gas figure for a stop lives in the core, not here.
 */
export function gasStatus(balance: bigint | null, floor: bigint | null): GasStatus {
  if (balance === null || floor === null || floor <= 0n) return { kind: 'unknown' };
  if (balance >= floor) return { kind: 'ok' };
  const stops = (balance * stopsInFloor) / floor;
  return stops < 1n ? { kind: 'none' } : { kind: 'low', stops: Number(stops) };
}
