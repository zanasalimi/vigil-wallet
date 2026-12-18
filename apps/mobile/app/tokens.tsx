import { AccountGate } from '../src/screens/AccountGate';
import { TokensScreen } from '../src/screens/TokensScreen';
import { withParams } from '../src/nav/routes';
import { useNav } from '../src/nav/useNav';

export default function TokensRoute() {
  const nav = useNav();
  return (
    <AccountGate>
      {(account) => (
        <TokensScreen
          account={account.address}
          onBack={() => {
            nav.back();
          }}
          onOpenToken={(row) => {
            nav.open(
              withParams('/token', { chainId: String(row.chainId), token: row.token ?? 'native' }),
            );
          }}
        />
      )}
    </AccountGate>
  );
}
