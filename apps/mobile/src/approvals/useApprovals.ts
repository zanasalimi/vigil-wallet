import { useEffect } from 'react';

import { alertsController } from '../alerts/useAlerts';
import { coreNewUnlimited } from '../alerts/coreMatch';
import { coreRiskSubjects } from '../signing/riskSubjects';
import { useStore } from '../store/store';
import { useEnabledChains, useWallet } from '../wallet/context';
import type { WalletAccount, WalletServices } from '../wallet/services';
import { enabledChains } from '../wallet/settings';
import {
  createApprovalsController,
  type ApprovalsController,
  type ApprovalsState,
} from './controller';
import { scanSigningWallets } from './scanAll';

// Home and the Approvals tab read one scan, and a scan keeps running while the tab is closed.
const controllers = new WeakMap<WalletServices, Map<string, ApprovalsController>>();

export function approvalsController(
  wallet: WalletServices,
  account: WalletAccount,
): ApprovalsController {
  let perAccount = controllers.get(wallet);
  if (perAccount === undefined) {
    perAccount = new Map();
    controllers.set(wallet, perAccount);
  }
  const key = account.address.toLowerCase();
  const existing = perAccount.get(key);
  if (existing !== undefined) return existing;
  const created = createApprovalsController({
    account: account.address,
    walletId: account.walletId,
    chains: () => enabledChains(wallet.settings.get()),
    access: wallet.access,
    fetchPage: (query) => wallet.backend.approvals(query),
    persona: wallet.persona,
    nowMs: wallet.nowMs,
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    revoke: {
      builder: wallet.revokeBuilder,
      signer: wallet.signer,
      verdict: wallet.backend.verdict,
      risk: wallet.backend.risk,
      riskSubjects: coreRiskSubjects,
    },
    ...(wallet.limitBuilder === undefined ? {} : { limit: wallet.limitBuilder }),
    onScanned: (_chainId, previous, current) => {
      try {
        alertsController(wallet).addDrafts(coreNewUnlimited(previous, current));
      } catch {
        // A failed comparison only means no alert this time; it must never fail the scan.
      }
    },
  });
  perAccount.set(key, created);
  return created;
}

export function useApprovals(account: WalletAccount): {
  state: ApprovalsState;
  controller: ApprovalsController;
} {
  const wallet = useWallet();
  const controller = approvalsController(wallet, account);
  const state = useStore(controller.state, (value) => value);
  const chains = useEnabledChains();
  const networks = chains.map((chain) => chain.id).join(',');
  useEffect(() => {
    void controller.load();
  }, [controller, networks]);
  return { state, controller };
}

/** Keeps every signing wallet's approvals scanned, so an alert can name any of them. */
export function useScanSigningWallets(): void {
  const wallet = useWallet();
  const chains = useEnabledChains();
  const networks = chains.map((chain) => chain.id).join(',');
  useEffect(() => {
    let active = true;
    void wallet.signer
      .accounts()
      .then((accounts) =>
        active
          ? scanSigningWallets(accounts, (account) => approvalsController(wallet, account))
          : undefined,
      )
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [wallet, networks]);
}
