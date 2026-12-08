import { useRouter } from 'expo-router';

import { AccountGate } from '../src/screens/AccountGate';
import { HistoryScreen } from '../src/screens/HistoryScreen';

export default function HistoryRoute() {
  const router = useRouter();
  return (
    <AccountGate>
      {(account) => (
        <HistoryScreen
          account={account}
          onBack={() => {
            router.back();
          }}
        />
      )}
    </AccountGate>
  );
}
