/**
 * A generous gas figure for the canceller's one storage write plus the call around it. The
 * guardian only needs a rough count of how many stops it can still pay for, so it is a round
 * ceiling rather than an estimate.
 */
export const cancelGas = 80_000n;

/** Below this many stops the guardian asks for a top-up. */
export const lowStops = 3n;

export type GasStatus =
  | { kind: 'ok' }
  | { kind: 'low'; stops: number }
  /** Not enough for even one stop. */
  | { kind: 'none' }
  /** The balance or the fee could not be read, so nothing is claimed either way. */
  | { kind: 'unknown' };

/** How many stops the balance covers at the fee cap the next one would use. */
export function gasStatus(balance: bigint | null, maxFeePerGas: bigint | null): GasStatus {
  if (balance === null || maxFeePerGas === null || maxFeePerGas <= 0n) return { kind: 'unknown' };
  const stops = balance / (cancelGas * maxFeePerGas);
  if (stops < 1n) return { kind: 'none' };
  if (stops < lowStops) return { kind: 'low', stops: Number(stops) };
  return { kind: 'ok' };
}
