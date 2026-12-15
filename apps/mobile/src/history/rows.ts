import { activityCopy } from '../copy/activity';
import { formatClock, groupByDay } from '../time/time';
import { isApproval, type HistoryEntry } from './build';

export type ActivityItem =
  | { kind: 'header'; key: string; label: string }
  | { kind: 'entry'; key: string; entry: HistoryEntry; replaceable: boolean };

/** Day headings and entries in one flat list, so a long history can be virtualised. */
export function flattenActivity(
  entries: readonly HistoryEntry[],
  nowMs: number,
  isReplaceable: (hash: string) => boolean = () => false,
): ActivityItem[] {
  return groupByDay(entries, nowMs).flatMap((group) => [
    { kind: 'header' as const, key: `day:${group.label}`, label: group.label },
    ...group.items.map((entry) => ({
      kind: 'entry' as const,
      key: entry.id,
      entry,
      replaceable: entry.status === 'pending' && isReplaceable(entry.hash),
    })),
  ]);
}

/** A name when there is one, else the address short enough for a row. */
export function counterpartyLabel(entry: HistoryEntry): string {
  if (entry.counterpartyName !== null) return entry.counterpartyName;
  // The word joiner stops a line break after the ellipsis, which would strand the last four characters.
  return `${entry.counterparty.slice(0, 6)}…⁠${entry.counterparty.slice(-4)}`;
}

export function entryTitle(entry: HistoryEntry): string {
  if (isApproval(entry)) return activityCopy.revoked(entry.symbol);
  return entry.direction === 'sent' ? activityCopy.sent : activityCopy.received;
}

/** The second line of a row. A failed or dropped transfer says plainly what that means for the money. */
export function entrySubtitle(entry: HistoryEntry, pendingSeconds: number): string {
  if (entry.status === 'failed') return activityCopy.failedLine;
  if (entry.status === 'not-sent') return activityCopy.notSentLine;
  if (entry.status === 'pending') return activityCopy.pendingFor(pendingSeconds);
  const who = counterpartyLabel(entry);
  const line = isApproval(entry)
    ? who
    : entry.direction === 'sent'
      ? activityCopy.to(who)
      : activityCopy.from(who);
  return `${line} \u00b7 ${formatClock(entry.atMs)}`;
}

export function pendingSeconds(entry: HistoryEntry, nowMs: number): number {
  return entry.status === 'pending' ? Math.max(0, Math.floor((nowMs - entry.atMs) / 1000)) : 0;
}
