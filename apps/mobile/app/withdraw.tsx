import { useLocalSearchParams } from 'expo-router';

import { useNav } from '../src/nav/useNav';
import { AccountGate } from '../src/screens/AccountGate';
import { WithdrawScreen } from '../src/vaultbook/withdraw/WithdrawScreen';

export default function WithdrawRoute() {
  const nav = useNav();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <AccountGate as="signing">
      {(account) => (
        <WithdrawScreen
          vaultId={vault ?? ''}
          ownAddress={account.address}
          ownName={account.name}
          onReceive={() => {
            nav.open('/receive');
          }}
          onClose={() => {
            nav.back();
          }}
        />
      )}
    </AccountGate>
  );
}
