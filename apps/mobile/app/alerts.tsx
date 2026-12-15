import { AlertsScreen } from '../src/screens/AlertsScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

export default function AlertsRoute() {
  const nav = useNav();
  return (
    <AlertsScreen
      onBack={() => {
        nav.back();
      }}
      onOpenAlert={(key) => {
        nav.open(withParams('/alert', { key }));
      }}
      onReviewApprovals={() => {
        nav.goTo('/approvals');
      }}
      onOpenSettings={() => {
        nav.goTo('/settings');
      }}
    />
  );
}
