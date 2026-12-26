import type { SentRecord } from '../store/persona';
import type { PreparedSend } from '../send/prepare';
import type { ReplaceKind, ReplacementPlan } from '../send/replace';

export const feeLevels = ['slow', 'normal', 'fast'] as const;
export type FeeLevel = (typeof feeLevels)[number];

export type ReadyPlan = Extract<ReplacementPlan, { ok: true }>;

/** Slow, Normal and Fast are the plan's slow, fast and fastest fees. */
export function preparedFor(plan: ReadyPlan, level: FeeLevel): PreparedSend {
  return level === 'slow' ? plan.slow : level === 'normal' ? plan.fast : plan.fastest;
}

/** The most the original could have cost, which the replacement takes the place of. */
export function originalMaxFee(record: SentRecord): bigint {
  return record.gasLimit * record.maxFeePerGas + record.l1FeeBuffer;
}

/** What the replacement can cost beyond the original, never below zero. */
export function extraCost(prepared: PreparedSend, record: SentRecord): bigint {
  const extra = prepared.maxTotalFee - originalMaxFee(record);
  return extra > 0n ? extra : 0n;
}

/**
 * How much native currency is missing to pay for the replacement, or null when the balance is
 * unknown or enough. The original is still pending, so its value and fee are still in the balance.
 */
export function shortfall(
  plan: ReadyPlan,
  prepared: PreparedSend,
  record: SentRecord,
  kind: ReplaceKind,
): bigint | null {
  if (plan.balance === null) return null;
  const value = kind === 'speed-up' && record.token === null ? record.amount : 0n;
  const missing = prepared.maxTotalFee + value - plan.balance;
  return missing > 0n ? missing : null;
}
