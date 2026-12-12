import { getAddress, isAddress, type Address } from 'viem';

export type Recipient =
  | { kind: 'address'; address: Address }
  | { kind: 'name'; name: string }
  | { kind: 'bad-checksum' }
  | { kind: 'invalid' };

const hex40 = /^0x[0-9a-fA-F]{40}$/;

/** Classifies what the user typed or pasted. Mixed-case input must pass EIP-55. */
// Copying from right-to-left text, or from many chat apps, carries invisible direction and
// joiner marks along with the address. An address is plain ASCII, so they are dropped; what is
// left must still be an exact address, so this cannot turn a look-alike into a valid one.
const invisibleMarks = /\p{Cf}/gu;

export function parseRecipient(input: string): Recipient {
  const text = input.replace(invisibleMarks, '').trim();
  if (hex40.test(text)) {
    const digits = text.slice(2);
    const mixed = digits !== digits.toLowerCase() && digits !== digits.toUpperCase();
    if (mixed && !isAddress(text, { strict: true })) return { kind: 'bad-checksum' };
    return { kind: 'address', address: getAddress(text.toLowerCase()) };
  }
  if (text.includes('.') && !text.startsWith('0x') && !/\s/u.test(text)) {
    return { kind: 'name', name: text };
  }
  return { kind: 'invalid' };
}

export function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** The 40 hex digits in ten groups of four, for display and for screen readers. */
export function chunkAddress(address: string): string[] {
  const digits = address.slice(2);
  const groups: string[] = [];
  for (let at = 0; at < digits.length; at += 4) groups.push(digits.slice(at, at + 4));
  return groups;
}

const zeroAddress = `0x${'0'.repeat(40)}`;
const deadAddress = '0x000000000000000000000000000000000000dead';

export type BlockedReason = 'burn' | 'token-contract';

/** Addresses nobody controls, and the token's own contract. No override exists for either. */
export function blockedReason(
  address: string,
  tokenContracts: readonly string[],
): BlockedReason | null {
  const lower = address.toLowerCase();
  if (lower === zeroAddress || lower === deadAddress) return 'burn';
  return tokenContracts.some((contract) => contract.toLowerCase() === lower)
    ? 'token-contract'
    : null;
}

export interface KnownAddress {
  address: string;
  label: string;
  /** Milliseconds since the epoch, or null when the address was never sent to. */
  lastUsedAt: number | null;
}

const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

function sharesEnds(a: string, b: string, count: number): boolean {
  const x = a.slice(2).toLowerCase();
  const y = b.slice(2).toLowerCase();
  return x.slice(0, count) === y.slice(0, count) && x.slice(-count) === y.slice(-count);
}

/**
 * An address that is not one of the known ones but starts and ends like one. Four and four
 * characters always count; three and three count when the known address was used in the last
 * 30 days, because that is the one a copy from history would reach.
 */
export function findLookalike(
  candidate: string,
  known: readonly KnownAddress[],
  now: number,
): { address: string; label: string } | null {
  for (const entry of known) {
    if (sameAddress(candidate, entry.address)) continue;
    const recent = entry.lastUsedAt !== null && now - entry.lastUsedAt <= thirtyDaysMs;
    if (
      sharesEnds(candidate, entry.address, 4) ||
      (recent && sharesEnds(candidate, entry.address, 3))
    ) {
      return { address: entry.address, label: entry.label };
    }
  }
  return null;
}

/** True at every hex position (0 to 39) where the two addresses differ. */
export function diffAddresses(a: string, b: string): boolean[] {
  const x = a.slice(2).toLowerCase();
  const y = b.slice(2).toLowerCase();
  return Array.from({ length: 40 }, (_, at) => x[at] !== y[at]);
}
