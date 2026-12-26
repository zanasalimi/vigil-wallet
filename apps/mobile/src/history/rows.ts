import { activityCopy } from '../copy/activity';
import type { NetworkMode } from '../chains/chains';
import { fiatValueE18, formatFeeFiat, formatFiat } from '../money/amount';
import { freshnessOf, priceFor, type PriceSnapshot } from '../prices/prices';
import { dayLabel, formatClock, groupByDay } from '../time/time';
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
  const who = counterpartyLabel(entry);
  if (entry.event !== undefined) {
    return entry.event.outcome === 'blocked'
      ? activityCopy.approval.blocked
      : activityCopy.approval.approved(who);
  }
  if (isApproval(entry)) return activityCopy.revoked(who);
  return entry.direction === 'sent' ? activityCopy.to(who) : activityCopy.from(who);
}

/**
 * The second line of a row. A failed or dropped transfer says plainly what that means for the money.
 * The day sits in the line because a row on Home has no day heading above it.
 */
export function entrySubtitle(entry: HistoryEntry, pendingSeconds: number, nowMs: number): string {
  if (entry.event?.outcome === 'blocked') {
    return `${dayLabel(entry.atMs, nowMs)}, ${formatClock(entry.atMs)}`;
  }
  if (entry.status === 'failed') return activityCopy.failedLine;
  if (entry.status === 'not-sent') return activityCopy.notSentLine;
  if (entry.status === 'pending') return activityCopy.pendingFor(pendingSeconds);
  return `${dayLabel(entry.atMs, nowMs)}, ${formatClock(entry.atMs)}`;
}

export function pendingSeconds(entry: HistoryEntry, nowMs: number): number {
  return entry.status === 'pending' ? Math.max(0, Math.floor((nowMs - entry.atMs) / 1000)) : 0;
}

/** What the transfer is worth at today's price, or null when there is no price to trust (always on testnets). */
export function entryFiat(
  entry: HistoryEntry,
  prices: PriceSnapshot | null,
  mode: NetworkMode,
  nowMs: number,
): string | null {
  if (mode !== 'mainnet' || prices === null || isApproval(entry)) return null;
  if (freshnessOf(prices.asOfMs, nowMs) === 'unavailable') return null;
  const price = priceFor(prices, entry.chainId, entry.token);
  return price === undefined
    ? null
    : formatFiat(fiatValueE18(entry.amount, entry.decimals, price.usdE18));
}

/** What the network fee of a settled transaction cost in dollars, or null where there is no price to trust. */
export function entryFeeFiat(
  entry: HistoryEntry,
  prices: PriceSnapshot | null,
  mode: NetworkMode,
  nowMs: number,
): string | null {
  if (mode !== 'mainnet' || prices === null || entry.feePaid === null) return null;
  if (freshnessOf(prices.asOfMs, nowMs) === 'unavailable') return null;
  const price = priceFor(prices, entry.chainId, null);
  return price === undefined ? null : formatFeeFiat(fiatValueE18(entry.feePaid, 18, price.usdE18));
}
