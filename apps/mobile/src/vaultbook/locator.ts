import { getAddress, isAddress, keccak256, toBytes } from 'viem';

/** Ten minutes: long enough to restore and scan, short enough that a photo of the screen goes stale. */
export const locatorTtlSecs = 600;

// Crockford's alphabet: no I, L, O or U, so a code read aloud or typed is not misread.
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const prefix = 'vigil-vault';

export interface Locator {
  /** What the QR code carries. */
  text: string;
  /** The same check code, in two groups of four, for the two phones to compare by eye. */
  code: string;
  /** Unix seconds. */
  expiresAt: number;
}

export type LocatorRefusal = 'malformed' | 'forged' | 'expired' | 'wrong-network';

export type ParsedLocator =
  | { ok: true; chainId: number; safe: string; expiresAt: number }
  | { ok: false; reason: LocatorRefusal };

/** Eight symbols that bind the chain, the address and the expiry, so a changed field is caught. */
function checkOf(chainId: number, safe: string, expiresAt: number): string {
  const digest = toBytes(
    keccak256(toBytes(`${String(chainId)}:${safe.toLowerCase()}:${String(expiresAt)}`)),
  );
  let out = '';
  for (let i = 0; i < 8; i++) {
    const byte = digest[i] ?? 0;
    out += alphabet[byte % alphabet.length] ?? '0';
  }
  return out;
}

/**
 * A pointer to a vault, not a credential. It holds the chain and the vault's public address and
 * nothing else; a phone that scans it still has to find the vault with its own keys on the chain.
 */
export function encodeLocator(input: { chainId: number; safe: string; now: number }): Locator {
  const expiresAt = input.now + locatorTtlSecs;
  const check = checkOf(input.chainId, input.safe, expiresAt);
  return {
    text: `${prefix}:1:${String(input.chainId)}:${input.safe}:${String(expiresAt)}:${check}`,
    code: `${check.slice(0, 4)} ${check.slice(4)}`,
    expiresAt,
  };
}

export function parseLocator(
  text: string,
  expected: { chainId: number; now: number },
): ParsedLocator {
  const parts = text.trim().split(':');
  const [head, version, chain, safe, expiry, check] = parts;
  if (parts.length !== 6 || head !== prefix || version !== '1') {
    return { ok: false, reason: 'malformed' };
  }
  if (
    chain === undefined ||
    safe === undefined ||
    expiry === undefined ||
    check === undefined ||
    !/^\d{1,10}$/.test(chain) ||
    !/^\d{1,12}$/.test(expiry) ||
    !isAddress(safe, { strict: false })
  ) {
    return { ok: false, reason: 'malformed' };
  }
  const chainId = Number(chain);
  const expiresAt = Number(expiry);
  if (check.toUpperCase() !== checkOf(chainId, safe, expiresAt)) {
    return { ok: false, reason: 'forged' };
  }
  // A code that outlives the usual window was not made by this app.
  if (expiresAt > expected.now + locatorTtlSecs) return { ok: false, reason: 'forged' };
  if (chainId !== expected.chainId) return { ok: false, reason: 'wrong-network' };
  if (expiresAt <= expected.now) return { ok: false, reason: 'expired' };
  return { ok: true, chainId, safe: getAddress(safe), expiresAt };
}
