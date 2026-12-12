import { useEffect } from 'react';

import { vaultNews } from '../alerts/state';
import { chainById } from '../chains/chains';
import { coreRiskSubjects } from '../signing/riskSubjects';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import type { WalletAccount, WalletServices } from '../wallet/services';
import { createVaultController, type VaultController, type VaultState } from './controller';
import { queueMemoryFor } from './queue';
import { useReread } from './useReread';

/** The one network vaults run on while the contracts are only deployed for the demo. */
export const vaultChainId = 84532;

// One controller per account, so leaving the tab does not drop a setup that is still confirming.
const controllers = new WeakMap<WalletServices, Map<string, VaultController>>();

function controllerFor(wallet: WalletServices, account: WalletAccount): VaultController {
  let perAccount = controllers.get(wallet);
  if (perAccount === undefined) {
    perAccount = new Map();
    controllers.set(wallet, perAccount);
  }
  const key = account.address.toLowerCase();
  const existing = perAccount.get(key);
  if (existing !== undefined) return existing;
  const created = createVaultController({
    chain: chainById(vaultChainId),
    account,
    access: wallet.access,
    vaultCore: wallet.vaultCore,
    vaultSigner: wallet.vaultSigner,
    signer: wallet.signer,
    verdict: wallet.backend.verdict,
    risk: wallet.backend.risk,
    riskSubjects: coreRiskSubjects,
    persona: wallet.persona,
    vaultQueue: wallet.backend.vaultQueue,
    queueMemory: queueMemoryFor(wallet),
    vaultWatch: wallet.backend.vaultWatch,
    randomSalt: wallet.randomSalt,
    nowMs: wallet.nowMs,
    onSetupFailed: () => {
      wallet.pairedGuardian.set(null);
      // The native side holds the plan salt and the unchecked pin; only it can drop them.
      void wallet.vault.pairAbandon();
    },
    onSetupVerified: (config, evidence) => {
      void wallet.vault.pairVerified(String(config.chainId), config.safe, [...evidence]);
    },
  });
  perAccount.set(key, created);
  return created;
}

export function useVault(account: WalletAccount): {
  state: VaultState;
  controller: VaultController;
} {
  const wallet = useWallet();
  const controller = controllerFor(wallet, account);
  const state = useStore(controller.state, (value) => value);
  const ready = state.stage.kind === 'ready';
  const idle = state.stage.kind === 'none';
  // A creation signed before the app closed is checked against the chain, never sent again.
  useEffect(() => {
    void controller.resume();
  }, [controller]);
  useEffect(() => {
    if (ready || idle) void controller.refresh();
  }, [controller, ready, idle]);
  // A stop from the guardian phone reaches this phone as an alert, by push or by the feed's poll.
  const news = useStore(wallet.persona, (persona) => vaultNews(persona.alerts));
  useReread(async () => {
    const kind = controller.state.get().stage.kind;
    if (kind === 'ready' || kind === 'none') await controller.refresh();
  }, news);
  return { state, controller };
}
