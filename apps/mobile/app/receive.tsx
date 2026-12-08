import { useRouter } from 'expo-router';

import { AccountGate } from '../src/screens/AccountGate';
import { ReceiveScreen } from '../src/screens/ReceiveScreen';

export default function ReceiveRoute() {
  const router = useRouter();
  return (
    <AccountGate>
      {(account) => (
        <ReceiveScreen
          account={account}
          onBackUp={() => {
            router.replace('/backup');
          }}
          onBack={() => {
            router.back();
          }}
        />
      )}
    </AccountGate>
  );
}
