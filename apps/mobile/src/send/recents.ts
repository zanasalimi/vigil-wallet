import type { Address } from 'viem';

import type { Contact, SentRecord } from '../store/persona';

export interface RecentPerson {
  address: Address;
  /** The address-book name, else the name the person typed, else nothing. */
  name: string | null;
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
    out.push({ address: record.to, name: contact?.name ?? record.recipientName });
  }
  return out;
}
