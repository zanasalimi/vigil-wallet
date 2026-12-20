import { useMemo } from 'react';

import { openAlerts } from '../alerts/state';
import { useAlerts } from '../alerts/useAlerts';
import { ApprovalsView } from './ApprovalsView';
import { useApprovals } from '../approvals/useApprovals';
import { useRefreshOnFocus } from '../approvals/useRefreshOnFocus';
import { useTabBarClearance } from '../shell/TabBar';
import { useWallet } from '../wallet/context';
import type { Wallet } from '../../modules/signer';
import { chipFor } from '../wallet/chipOf';
import type { WalletAccount } from '../wallet/services';

export interface ApprovalsScreenProps {
  account: WalletAccount;
  /** Whether this tab is the one on screen. */
  focused: boolean;
  /** The wallet the account came from; a watched one makes the list read only. */
  walletShown?: Wallet | null;
  onOpenAlert?: (key: string) => void;
}

/** The Approvals tab: one scan per account, shared with Home, and revoke through the native sheet. */
export function ApprovalsScreen({
  account,
  focused,
  walletShown = null,
  onOpenAlert,
}: ApprovalsScreenProps) {
  const wallet = useWallet();
  const { state, controller } = useApprovals(account);
  const clearance = useTabBarClearance();
  const { data: alertData } = useAlerts();
  const alerts = useMemo(() => openAlerts(alertData), [alertData]);
  const refreshing = state.chains.some((chain) => chain.status === 'loading');
  useRefreshOnFocus(() => {
    void controller.load();
  }, focused);
  return (
    <ApprovalsView
      state={state}
      nowMs={wallet.nowMs()}
      watchOnly={walletShown !== null && !walletShown.canSign}
      bottomClearance={clearance}
      wallet={chipFor(account, walletShown)}
      alerts={alerts}
      {...(onOpenAlert === undefined ? {} : { onOpenAlert })}
      refreshing={refreshing}
      onRefresh={() => {
        void controller.load();
      }}
      onRevoke={(row) => {
        void controller.revoke(row);
      }}
      onRetry={(chainId) => {
        void controller.retry(chainId);
      }}
      onDismissNotice={() => {
        controller.dismissNotice();
      }}
    />
  );
}
