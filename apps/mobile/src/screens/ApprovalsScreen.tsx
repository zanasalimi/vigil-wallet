import { ApprovalsView } from './ApprovalsView';
import { useApprovals } from '../approvals/useApprovals';
import { useRefreshOnFocus } from '../approvals/useRefreshOnFocus';
import { useTabBarClearance } from '../shell/FloatingTabBar';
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
  useRefreshOnFocus(() => {
    void controller.load();
  }, focused);
  return (
    <ApprovalsView
      state={state}
      nowMs={wallet.nowMs()}
      watchOnly={false}
      bottomClearance={clearance}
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
