import { useIsFocused } from 'expo-router';

import { AccountGate } from '../../src/screens/AccountGate';
import { ApprovalsScreen } from '../../src/screens/ApprovalsScreen';

export default function ApprovalsRoute() {
  const focused = useIsFocused();
  return (
    <AccountGate>
      {(account, wallet) => (
        <ApprovalsScreen account={account} focused={focused} walletShown={wallet} />
      )}
    </AccountGate>
  );
}
