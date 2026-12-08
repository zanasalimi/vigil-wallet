import { ApprovalsView } from './ApprovalsView';
import { useApprovals } from '../approvals/useApprovals';
import { useTabBarClearance } from '../shell/FloatingTabBar';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';

export interface ApprovalsScreenProps {
  account: WalletAccount;
}

/** The Approvals tab: one scan per account, shared with Home, and revoke through the native sheet. */
export function ApprovalsScreen({ account }: ApprovalsScreenProps) {
  const wallet = useWallet();
  const { state, controller } = useApprovals(account);
  const clearance = useTabBarClearance();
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
