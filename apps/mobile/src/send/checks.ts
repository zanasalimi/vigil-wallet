import type { Hex } from 'viem';

import type { VerdictInput, VerdictResult } from '../api/simulate';
import { transactionRiskVerdicts, type TransactionRiskDeps } from '../signing/riskVerdicts';
import type { ClientCaution, SigningVerdict } from '../signing/signer';

export interface CheckDeps extends TransactionRiskDeps {
  /** Asks the backend to simulate the transaction. Absent when no backend is configured. */
  verdict?: (query: VerdictInput) => Promise<VerdictResult>;
}

export interface SendChecks {
  /** Null when the backend was not asked or the request threw. */
  verdict: VerdictResult | null;
  riskVerdicts: readonly SigningVerdict[];
  /** When the answers were asked for; without it they are asked for again before signing. */
  checkedAtMs?: number;
}

export interface CheckQuery {
  chainId: number;
  from: string;
  unsignedTransaction: Hex;
  headBlock: bigint | null;
}

/**
 * What the checks stage can honestly say before the core has seen the answers. Only the
 * native core verifies a verdict and can block, so this never says "blocked": a failed check
 * only ever makes signing harder.
 */
export type CheckOutcome = 'safe' | 'caution' | 'unavailable';

/** How many services the check asks, for the "Checking with n sources" line. */
export function sourceCount(deps: CheckDeps): number {
  return (deps.verdict === undefined ? 0 : 1) + (deps.risk === undefined ? 0 : 1);
}

/**
 * Runs the simulation and the risk lookups for the exact bytes about to be signed. A missing
 * answer is not an error here: the core marks the transaction unchecked and asks for more.
 */
export async function checkSend(deps: CheckDeps, query: CheckQuery): Promise<SendChecks> {
  const [verdict, riskVerdicts] = await Promise.all([
    deps.verdict?.(query).catch(() => null) ?? Promise.resolve(null),
    transactionRiskVerdicts(deps, query),
  ]);
  return { verdict, riskVerdicts };
}

export function checkOutcome(checks: SendChecks, cautions: readonly ClientCaution[]): CheckOutcome {
  if (checks.verdict?.ok !== true) return 'unavailable';
  return cautions.length > 0 ? 'caution' : 'safe';
}
