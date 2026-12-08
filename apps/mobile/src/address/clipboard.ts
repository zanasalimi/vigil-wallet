import { isAddress } from 'viem';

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
  address: string;
  at: number;
}

const isAnyAddress = (value: string): boolean => isAddress(value, { strict: false });
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Lives in memory for one unlocked session, so locking drops it with everything else and it
 * never touches storage. Addresses are public, so they are compared directly.
 */
export function createClipboardGuard(nowMs: () => number): ClipboardGuard {
  let copied: Copied | null = null;
  let pasted: string | null = null;

  const fresh = (): Copied | null =>
    copied !== null && nowMs() - copied.at < clipboardMemoryMs ? copied : null;

  return {
    remember(address) {
      if (!isAnyAddress(address)) return;
      copied = { address, at: nowMs() };
    },
    notePaste(text) {
      const candidate = text.trim();
      pasted = isAnyAddress(candidate) ? candidate : null;
    },
    mismatchFor(recipient) {
      const known = fresh();
      if (known === null || pasted === null) return null;
      if (!isAnyAddress(recipient)) return null;
      return sameAddress(recipient, pasted) && !sameAddress(recipient, known.address)
        ? known.address
        : null;
    },
    clear() {
      copied = null;
      pasted = null;
    },
  };
}
