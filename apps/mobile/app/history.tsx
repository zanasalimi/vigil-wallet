import { AccountGate } from '../src/screens/AccountGate';
import { HistoryScreen } from '../src/screens/HistoryScreen';
import { useNav } from '../src/nav/useNav';

export default function HistoryRoute() {
  const nav = useNav();
  return (
    <AccountGate>
      {(account, wallet) => (
        <HistoryScreen
          account={account}
          walletShown={wallet}
          onBack={() => {
            nav.back();
          }}
        />
      )}
    </AccountGate>
  );
}
