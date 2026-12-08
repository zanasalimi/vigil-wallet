import type { ReceiptInfo } from '../rpc/reader';
import type { SentRecord } from '../store/persona';

export interface Observation {
  /** The account's latest (not pending) transaction count, or null when unreadable. */
  latestNonce: number | null;
  receipt: ReceiptInfo | null;
  /** At least one endpoint still knows the transaction by hash. */
  seen: boolean;
}

export interface ReconcileResult {
  records: SentRecord[];
  /** A replacement was dropped because the original mined first. */
  originalConfirmedFirst: boolean;
}

const droppedAfterMs = 10 * 60_000;
export const replaceAfterMs = 30_000;

function finished(record: SentRecord): boolean {
  return record.status === 'confirmed' || record.status === 'failed';
}

/**
 * Brings stored records in line with what the chain shows. A nonce taken by a different
 * transaction means this one was replaced (or cancelled, when the winner was its cancel).
 */
export function reconcile(
  records: readonly SentRecord[],
  observations: Readonly<Record<string, Observation | undefined>>,
  nowMs: number,
): ReconcileResult {
  const first = records.map((record): SentRecord => {
    if (finished(record)) return record;
    const seen = observations[record.hash];
    if (seen?.receipt) {
      return {
        ...record,
        status: seen.receipt.status === 'success' ? 'confirmed' : 'failed',
        feePaid: seen.receipt.feePaid,
      };
    }
    return record;
  });

  let originalConfirmedFirst = false;
  const kept = first.filter((record) => {
    if (record.replaces === null || record.status === 'confirmed') return true;
    const original = first.find((other) => other.hash === record.replaces);
    if (original?.status === 'confirmed') {
      originalConfirmedFirst = true;
      return false;
    }
    return true;
  });

  const records2 = kept.map((record): SentRecord => {
    if (finished(record)) return record;
    const seen = observations[record.hash];
    const slotTaken = (seen?.latestNonce ?? -1) > record.nonce;
    if (slotTaken) {
      const winner = kept.find(
        (other) =>
          other.hash !== record.hash &&
          other.chainId === record.chainId &&
          other.from.toLowerCase() === record.from.toLowerCase() &&
          other.nonce === record.nonce &&
          other.status === 'confirmed',
      );
      return { ...record, status: winner?.kind === 'cancel' ? 'cancelled' : 'replaced' };
    }
    if (seen === undefined) return record;
    if (!seen.seen && nowMs - record.sentAtMs >= droppedAfterMs)
      return { ...record, status: 'not-sent' };
    return { ...record, status: 'pending' };
  });

  return { records: records2, originalConfirmedFirst };
}

/** Speed up and Cancel appear after 30 s, and only while the chain has not used the nonce. */
export function canReplace(record: SentRecord, latestNonce: number | null, nowMs: number): boolean {
  return (
    record.status === 'pending' &&
    latestNonce !== null &&
    latestNonce <= record.nonce &&
    nowMs - record.sentAtMs >= replaceAfterMs
  );
}
