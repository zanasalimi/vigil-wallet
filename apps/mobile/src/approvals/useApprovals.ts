import { useEffect } from 'react';
import { getAddress } from 'viem';

import { alertsController } from '../alerts/useAlerts';
import { coreNewUnlimited } from '../alerts/coreMatch';
import { walletAddressesForRefresh } from '../../modules/signer';
import { coreRiskSubjects } from '../signing/riskSubjects';
import { useStore } from '../store/store';
import { useAccounts, useEnabledChains, useWallet } from '../wallet/context';
import type { WalletAccount, WalletServices } from '../wallet/services';
import { enabledChains } from '../wallet/settings';
import {
  createApprovalsController,
  type ApprovalsController,
  type ApprovalsControllerDeps,
  type ApprovalsState,
} from './controller';
import { scanWallets } from './scanAll';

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
  const created = buildController(wallet, account, account.canSign !== false);
  perAccount.set(key, created);
  return created;
}

function raiseUnlimited(wallet: WalletServices): NonNullable<ApprovalsControllerDeps['onScanned']> {
  return (_chainId, previous, current) => {
    try {
      alertsController(wallet).addDrafts(coreNewUnlimited(previous, current));
    } catch {
      // A failed comparison only means no alert this time; it must never fail the scan.
    }
  };
}

function buildController(
  wallet: WalletServices,
  account: Pick<WalletAccount, 'address' | 'walletId'>,
  store: boolean,
): ApprovalsController {
  return createApprovalsController({
    account: account.address,
    walletId: account.walletId,
    store,
    chains: () => enabledChains(wallet.settings.get()),
    access: wallet.access,
    fetchPage: (query) => wallet.backend.approvals(query),
    persona: wallet.persona,
    nowMs: wallet.nowMs,
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    scanTimeout: (ms) => {
      let handle: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<void>((resolve) => {
        handle = setTimeout(resolve, ms);
      });
      return {
        expired,
        cancel: () => {
          clearTimeout(handle);
        },
      };
    },
    revoke: {
      builder: wallet.revokeBuilder,
      signer: wallet.signer,
      verdict: wallet.backend.verdict,
      risk: wallet.backend.risk,
      riskSubjects: coreRiskSubjects,
    },
    ...(wallet.limitBuilder === undefined ? {} : { limit: wallet.limitBuilder }),
    // A watched wallet and a padding scan raise no alerts: only a wallet this phone signs for does.
    ...(store ? { onScanned: raiseUnlimited(wallet) } : {}),
  });
}

/** A scan that is shown to no one and stores nothing: it only makes the request count the same for every persona. */
function throwawayController(
  wallet: WalletServices,
  address: string,
  signing: readonly WalletAccount[],
): ApprovalsController | { load(): Promise<void> } {
  const first = signing[0];
  if (first === undefined) return { load: () => Promise.resolve() };
  return buildController(wallet, { address: getAddress(address), walletId: first.walletId }, false);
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

/**
 * Keeps every signing wallet's approvals scanned, so an alert can name any of them. The scan covers all the
 * positions the signer lists, padding included, so its size does not show how many wallets there are.
 */
export function useScanSigningWallets(): void {
  const wallet = useWallet();
  const chains = useEnabledChains();
  const networks = chains.map((chain) => chain.id).join(',');
  const accounts = useAccounts();
  const held =
    accounts.status === 'ready'
      ? accounts.accounts.map((entry) => String(entry.walletId)).join(',')
      : '';
  useEffect(() => {
    if (accounts.status !== 'ready') return;
    const signing = accounts.accounts;
    let active = true;
    void Promise.resolve()
      .then(() => walletAddressesForRefresh())
      .then((addresses) =>
        active
          ? scanWallets({
              accounts: signing,
              addresses,
              forWallet: (account) => approvalsController(wallet, account),
              forOther: (address) => throwawayController(wallet, address, signing),
            })
          : undefined,
      )
      .catch(() => undefined);
    return () => {
      active = false;
    };
    // The wallets are read through their ids, so a new array of the same wallets does not scan again.
  }, [wallet, held, networks]);
}
