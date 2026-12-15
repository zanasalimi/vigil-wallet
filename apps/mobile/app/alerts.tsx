import { useRouter } from 'expo-router';

import { AlertsScreen } from '../src/screens/AlertsScreen';

export default function AlertsRoute() {
  const router = useRouter();
  return (
    <AlertsScreen
      onBack={() => {
        router.back();
      }}
      onOpenAlert={(key) => {
        router.push({ pathname: '/alert', params: { key } });
      }}
      onReviewApprovals={() => {
        router.navigate('/approvals');
      }}
      onOpenSettings={() => {
        router.navigate('/settings');
      }}
    />
  );
}
