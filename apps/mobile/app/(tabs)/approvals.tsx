import { useIsFocused } from 'expo-router';

import { AccountGate } from '../../src/screens/AccountGate';
import { withParams } from '../../src/nav/routes';
import { useNav } from '../../src/nav/useNav';
import { ApprovalsScreen } from '../../src/screens/ApprovalsScreen';

export default function ApprovalsRoute() {
  const focused = useIsFocused();
  const nav = useNav();
  return (
    <AccountGate>
      {(account, wallet) => (
        <ApprovalsScreen
          account={account}
          focused={focused}
          walletShown={wallet}
          onOpenAlert={(key) => {
            nav.open(withParams('/alert', { key }));
          }}
        />
      )}
    </AccountGate>
  );
}
