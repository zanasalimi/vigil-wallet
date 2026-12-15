import { useLocalSearchParams, useRouter } from 'expo-router';

import { AccountGate } from '../src/screens/AccountGate';
import { AlertDetailScreen } from '../src/screens/AlertDetailScreen';

export default function AlertRoute() {
  const router = useRouter();
  const { key } = useLocalSearchParams<{ key: string }>();
  return (
    <AccountGate>
      {(account) => (
        <AlertDetailScreen
          account={account}
          alertKey={key}
          onBack={() => {
            router.back();
          }}
          onOpenAlert={(next) => {
            router.replace({ pathname: '/alert', params: { key: next } });
          }}
          onOpenActivity={() => {
            router.navigate('/history');
          }}
        />
      )}
    </AccountGate>
  );
}
