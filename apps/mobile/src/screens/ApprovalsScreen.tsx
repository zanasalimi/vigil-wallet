import { useCallback, useMemo } from 'react';

import { ApprovalsView } from './ApprovalsView';
import { revokedItems } from '../approvals/revoked';
import { useApprovals } from '../approvals/useApprovals';
import { useRefreshOnFocus } from '../approvals/useRefreshOnFocus';
import { useRevokeAll } from '../approvals/useRevokeAll';
import { useTabBarClearance } from '../shell/FloatingTabBar';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';

export interface ApprovalsScreenProps {
  account: WalletAccount;
  /** Whether this tab is the one on screen. */
  focused: boolean;
}

/** The Approvals tab: one scan per account, shared with Home, and revoke through the native sheet. */
export function ApprovalsScreen({ account, focused }: ApprovalsScreenProps) {
  const wallet = useWallet();
  const { state, controller } = useApprovals(account);
  const clearance = useTabBarClearance();
  const sent = useStore(wallet.persona, (data) => data.sent);
  const explainerSeen = useStore(wallet.persona, (data) => data.approvalsExplainerSeen);
  const revoked = useMemo(() => revokedItems(sent), [sent]);
  const all = useRevokeAll(controller);
  const refreshing = state.chains.some((chain) => chain.status === 'loading');
  useRefreshOnFocus(() => {
    void controller.load();
  }, focused);
  const dismissExplainer = useCallback(() => {
    if (wallet.persona.get().approvalsExplainerSeen) return;
    wallet.persona.set((data) => ({ ...data, approvalsExplainerSeen: true }));
  }, [wallet.persona]);
  return (
    <ApprovalsView
      state={state}
      nowMs={wallet.nowMs()}
      watchOnly={false}
      bottomClearance={clearance}
      explainerSeen={explainerSeen}
      onDismissExplainer={dismissExplainer}
      revoked={revoked}
      refreshing={refreshing}
      onRefresh={() => {
        void controller.load();
      }}
      revokeAll={{
        state: all.state,
        onStart: all.start,
        onStop: all.stop,
        onKeepWaiting: all.keepWaiting,
        onReset: all.reset,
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
