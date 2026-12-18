import { useLocalSearchParams } from 'expo-router';

import { AccountGate } from '../src/screens/AccountGate';
import { AlertDetailScreen } from '../src/screens/AlertDetailScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

export default function AlertRoute() {
  const nav = useNav();
  const { key } = useLocalSearchParams<{ key: string }>();
  return (
    <AccountGate>
      {(account, wallet) => (
        <AlertDetailScreen
          account={account}
          walletShown={wallet}
          alertKey={key}
          onBack={() => {
            nav.back();
          }}
          onOpenAlert={(next) => {
            nav.replace(withParams('/alert', { key: next }));
          }}
          onOpenActivity={() => {
            nav.goTo('/history');
          }}
          onAddFunds={() => {
            nav.open('/receive');
          }}
        />
      )}
    </AccountGate>
  );
}
