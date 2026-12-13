import { useEffect } from 'react';

import type { Vault } from '../vault/vault';

// Screens can be stacked, for example the guardian screen under a request screen. Only the last
// one to close may drop the protection, or the screen below is left open to capture.
const holders = new WeakMap<object, number>();

/** Screens that show a pairing code or a request to approve block screenshots and recording. */
export function useSecureScreen(vault: Pick<Vault, 'setScreenSecure'>): void {
  useEffect(() => {
    const count = (holders.get(vault) ?? 0) + 1;
    holders.set(vault, count);
    if (count === 1) vault.setScreenSecure(true);
    return () => {
      const left = (holders.get(vault) ?? 1) - 1;
      holders.set(vault, left);
      if (left === 0) vault.setScreenSecure(false);
    };
  }, [vault]);
}
