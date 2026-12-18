import type { Address } from 'viem';

import type { Contact, SentRecord } from '../store/persona';

export interface RecentPerson {
  address: Address;
  /** The address-book name, else the name the person typed, else nothing. */
  name: string | null;
  /** When this account last sent to them, in the words the list shows. */
  when: string;
}

const day = 86_400_000;

/** How long ago a send was, in the design's words: "today", "yesterday", "last week". */
export function sentWhen(sentAtMs: number, nowMs: number): string {
  const days = Math.floor(Math.max(0, nowMs - sentAtMs) / day);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${String(days)} days ago`;
  if (days < 14) return 'last week';
  if (days < 60) return `${String(Math.floor(days / 7))} weeks ago`;
  return `${String(Math.floor(days / 30))} months ago`;
}

/** How many sends this account made to each address, keyed by lower-case address. */
export function sendCounts(sent: readonly SentRecord[], from: Address): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of sent) {
    if (record.kind !== 'send' || record.status === 'failed' || record.status === 'not-sent') {
      continue;
    }
    if (record.from.toLowerCase() !== from.toLowerCase()) continue;
    const key = record.to.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

const limit = 5;

/**
 * Up to five distinct people this account sent to, newest first. A name is shown only when the
 * person themselves gave it (address book) or typed it; nothing is taken from the chain.
 */
export function recentRecipients(
  sent: readonly SentRecord[],
  contacts: readonly Contact[],
  from: Address,
  nowMs: number = Date.now(),
): RecentPerson[] {
  const seen = new Set<string>();
  const out: RecentPerson[] = [];
  const ordered = [...sent].sort((a, b) => b.sentAtMs - a.sentAtMs);
  for (const record of ordered) {
    if (out.length === limit) break;
    if (record.kind !== 'send' || record.status === 'failed' || record.status === 'not-sent') {
      continue;
    }
    if (record.from.toLowerCase() !== from.toLowerCase()) continue;
    const key = record.to.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const contact = contacts.find((entry) => entry.address.toLowerCase() === key);
    out.push({
      address: record.to,
      name: contact?.name ?? record.recipientName,
      when: sentWhen(record.sentAtMs, nowMs),
    });
  }
  return out;
}
