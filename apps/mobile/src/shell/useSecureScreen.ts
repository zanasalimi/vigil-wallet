import { useEffect } from 'react';

import type { Vault } from '../vault/vault';

/** Screens that show a pairing code or a request to approve block screenshots and recording. */
export function useSecureScreen(vault: Pick<Vault, 'setScreenSecure'>): void {
  useEffect(() => {
    vault.setScreenSecure(true);
    return () => {
      vault.setScreenSecure(false);
    };
  }, [vault]);
}
