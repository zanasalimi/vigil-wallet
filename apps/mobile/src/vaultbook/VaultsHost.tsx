import { useMemo, type ReactNode } from 'react';

import { useWallet } from '../wallet/context';
import { createVaultsService } from './adapter';
import { VaultsProvider } from './context';

/**
 * Gives the vault screens the real service for the unlocked wallet. The service is made once per
 * unlock, so what it read under one persona is gone when the wallet locks and another opens.
 */
export function VaultsHost({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const service = useMemo(
    () =>
      createVaultsService({
        vault: wallet.vault,
        book: wallet.book,
        persona: wallet.persona,
        access: wallet.access,
        vaultCore: wallet.vaultCore,
        vaultSigner: wallet.vaultSigner,
        signer: wallet.signer,
        backend: wallet.backend,
        randomSalt: wallet.randomSalt,
        nowMs: wallet.nowMs,
      }),
    [wallet],
  );
  return <VaultsProvider service={service}>{children}</VaultsProvider>;
}
