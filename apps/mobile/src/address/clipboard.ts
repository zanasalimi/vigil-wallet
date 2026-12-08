import { isAddress, keccak256, toBytes, toHex } from 'viem';

/** How long an address Vigil copied is remembered, per the clipboard-hijack rule. */
export const clipboardMemoryMs = 10 * 60_000;

export interface ClipboardGuard {
  /** Call when a Vigil control puts an address on the clipboard. */
  remember(address: string): void;
  /** Call with text the user pasted into an address field. Never read the clipboard silently. */
  notePaste(text: string): void;
  /**
   * The address Vigil copied, if the user pasted something else within the memory window and
   * that pasted address is `recipient`. Derived from the recipient so it holds at signing time.
   */
  mismatchFor(recipient: string): string | null;
  clear(): void;
}

interface Copied {
  hash: string;
  /** Kept only to show both addresses in full when they differ; it is public, not a secret. */
  address: string;
  at: number;
}

/**
 * Lives in memory for one unlocked session, so locking drops it with everything else. It never
 * touches storage, and it compares salted hashes so nothing is matched by plain text.
 */
export function createClipboardGuard(salt: Uint8Array, nowMs: () => number): ClipboardGuard {
  const saltHex = toHex(salt);
  let copied: Copied | null = null;
  let pasted: { hash: string } | null = null;

  const hashOf = (address: string): string =>
    keccak256(toBytes(`${saltHex}${address.toLowerCase()}`));
  const fresh = (): Copied | null =>
    copied !== null && nowMs() - copied.at < clipboardMemoryMs ? copied : null;

  return {
    remember(address) {
      if (!isAddress(address, { strict: false })) return;
      copied = { hash: hashOf(address), address, at: nowMs() };
    },
    notePaste(text) {
      const candidate = text.trim();
      pasted = isAddress(candidate, { strict: false }) ? { hash: hashOf(candidate) } : null;
    },
    mismatchFor(recipient) {
      const known = fresh();
      if (known === null || pasted === null) return null;
      if (!isAddress(recipient, { strict: false })) return null;
      const hash = hashOf(recipient);
      return hash === pasted.hash && hash !== known.hash ? known.address : null;
    },
    clear() {
      copied = null;
      pasted = null;
    },
  };
}
