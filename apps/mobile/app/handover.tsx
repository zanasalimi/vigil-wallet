import { useRouter } from 'expo-router';

import { AccountGate } from '../src/screens/AccountGate';
import { HandoverScreen } from '../src/vaults/HandoverScreen';

export default function HandoverRoute() {
  const router = useRouter();
  return (
    <AccountGate>
      {(account) => (
        <HandoverScreen
          account={account}
          onClose={() => {
            router.back();
          }}
        />
      )}
    </AccountGate>
  );
}
