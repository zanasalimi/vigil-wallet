import { AccountGate } from '../src/screens/AccountGate';
import { AlertsScreen } from '../src/screens/AlertsScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

export default function AlertsRoute() {
  const nav = useNav();
  return (
    <AccountGate>
      {(account) => (
        <AlertsScreen
          account={account}
          onOpenAlert={(key) => {
            nav.open(withParams('/alert', { key }));
          }}
          onReviewApprovals={() => {
            nav.goTo('/approvals');
          }}
          onOpenSettings={() => {
            nav.goTo(withParams('/settings', { section: 'alerts' }));
          }}
          onOpenActivity={() => {
            nav.goTo('/history');
          }}
          onBack={() => {
            nav.back();
          }}
        />
      )}
    </AccountGate>
  );
}
