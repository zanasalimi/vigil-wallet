import { useMemo, type ReactNode } from 'react';

import { useWallet } from '../wallet/context';
import { createVaultsService } from './adapter';
import { VaultsProvider } from './context';

type ScenarioModule = typeof import('../dev/scenarioServices');

// Debug builds only: Metro drops this require, and the module with it, from release bundles.
const scenario = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('../dev/scenarioServices') as ScenarioModule)
  : null;

/**
 * Gives the vault screens the real service for the unlocked wallet. The service is made once per
 * unlock, so what it read under one persona is gone when the wallet locks and another opens.
 */
export function VaultsHost({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const service = useMemo(() => {
    const real = createVaultsService({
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
    });
    return scenario?.isScenarioServices(wallet) === true ? scenario.withKitVaults(real) : real;
  }, [wallet]);
  return <VaultsProvider service={service}>{children}</VaultsProvider>;
}
