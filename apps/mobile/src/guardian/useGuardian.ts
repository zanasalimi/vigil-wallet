import { useEffect } from 'react';
import { AppState } from 'react-native';

import { chainById } from '../chains/chains';
import { loadQueue } from '../vaults/queue';
import { readDelayState } from '../vaults/chainRead';
import { coreRiskSubjects } from '../signing/riskSubjects';
import { vaultChainId } from '../vaults/useVault';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import type { WalletAccount, WalletServices } from '../wallet/services';
import {
  createGuardianController,
  type GuardianController,
  type GuardianState,
} from './controller';

// One controller per unlock, so a stop that is still confirming survives leaving the screen.
const controllers = new WeakMap<WalletServices, GuardianController>();

function controllerFor(wallet: WalletServices, account: WalletAccount): GuardianController {
  const existing = controllers.get(wallet);
  if (existing !== undefined) return existing;
  const chain = chainById(vaultChainId);
  const created = createGuardianController({
    chain,
    account,
    access: wallet.access,
    vaultCore: wallet.vaultCore,
    signer: wallet.signer,
    verdict: wallet.backend.verdict,
    risk: wallet.backend.risk,
    riskSubjects: coreRiskSubjects,
    persona: wallet.persona,
    paired: wallet.vault.paired,
    loadQueue: async (record) => {
      const pair = wallet.access.signingPair(chain);
      if (pair === null) return { kind: 'unavailable' };
      return loadQueue(
        { pair, core: wallet.vaultCore, vaultQueue: wallet.backend.vaultQueue },
        record,
      );
    },
    readDelay: async (record) => {
      const pair = wallet.access.signingPair(chain);
      return pair === null ? null : readDelayState(pair, record.config.delay);
    },
    vaultWatch: wallet.backend.vaultWatch,
    nowMs: wallet.nowMs,
    onVerified: (config, evidence) => {
      void wallet.vault.pairVerified(String(config.chainId), config.safe, [...evidence]);
    },
    replaced: wallet.vault.pairReplaced,
    forgetVault: wallet.vault.pairForget,
  });
  controllers.set(wallet, created);
  return created;
}

/**
 * Brings the guardian screen up to date when it opens, when the app returns to the foreground
 * and when the alert feed changes, which is also what a push wake leads to.
 */
export function useGuardian(account: WalletAccount): {
  state: GuardianState;
  controller: GuardianController;
} {
  const wallet = useWallet();
  const controller = controllerFor(wallet, account);
  const state = useStore(controller.state, (value) => value);
  const alerts = useStore(wallet.persona, (persona) => persona.alerts);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void controller.load();
    });
    return () => {
      subscription.remove();
    };
  }, [controller]);
  useEffect(() => {
    void controller.load();
  }, [controller, alerts]);
  return { state, controller };
}
