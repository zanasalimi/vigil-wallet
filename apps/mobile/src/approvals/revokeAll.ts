import type { ApprovalRow } from './rows';

export interface RevokeAllHooks {
  /** Revokes one approval and says whether it is gone; a refusal at the signing sheet is false. */
  revoke: (row: ApprovalRow) => Promise<boolean>;
  /** True once the person chose to stop; checked before each approval. */
  stopped: () => boolean;
  /** Called as each approval starts, with its 1-based place in the run. */
  started: (place: number, total: number) => void;
}

export type RevokeAllOutcome = 'finished' | 'stopped' | 'failed';

export interface RevokeAllResult {
  revoked: number;
  outcome: RevokeAllOutcome;
}

/**
 * Revokes the approvals one at a time, in the order given. Each one is confirmed on its own, so a
 * refusal or a failure ends the run there: the ones already revoked stay revoked, and nothing
 * further is asked of the person.
 */
export async function runRevokeAll(
  rows: readonly ApprovalRow[],
  hooks: RevokeAllHooks,
): Promise<RevokeAllResult> {
  let revoked = 0;
  for (const [at, row] of rows.entries()) {
    if (hooks.stopped()) return { revoked, outcome: 'stopped' };
    hooks.started(at + 1, rows.length);
    const gone = await hooks.revoke(row);
    if (!gone) return { revoked, outcome: hooks.stopped() ? 'stopped' : 'failed' };
    revoked += 1;
  }
  return { revoked, outcome: hooks.stopped() ? 'stopped' : 'finished' };
}
