import { useEffect, useState } from 'react';

import type { Vault } from '../vault/vault';

const tickMs = 1000;

function read(vault: Vault): number {
  try {
    return vault.lockoutRemainingMs();
  } catch {
    return 0;
  }
}

/**
 * Time left of the PIN lock-out. The native side owns the clock and the counter; this only
 * polls it so the countdown on screen keeps pace and ends when the wait does.
 */
export function useLockout(vault: Vault): number {
  const [remaining, setRemaining] = useState(() => read(vault));
  useEffect(() => {
    const timer = setInterval(() => {
      setRemaining(read(vault));
    }, tickMs);
    return () => {
      clearInterval(timer);
    };
  }, [vault]);
  return remaining;
}
