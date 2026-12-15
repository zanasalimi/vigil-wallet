import { useLocalSearchParams } from 'expo-router';

import { useHomeData } from '../src/home/useHomeData';
import { AccountGate } from '../src/screens/AccountGate';
import { TokenDetailScreen } from '../src/screens/TokenDetailScreen';
import type { WalletAccount } from '../src/wallet/services';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

function TokenRoute({ account }: { account: WalletAccount }) {
  const nav = useNav();
  const params = useLocalSearchParams<{ chainId: string; token: string }>();
  const { model } = useHomeData(account.address);
  const row = model.rows
    .concat(model.hidden)
    .find(
      (entry) =>
        String(entry.chainId) === params.chainId &&
        (entry.token ?? 'native').toLowerCase() === params.token.toLowerCase(),
    );
  return (
    <TokenDetailScreen
      row={row}
      loading={!model.loaded}
      onBack={() => {
        nav.back();
      }}
      onSend={() => {
        nav.open(withParams('/send', { token: row?.token ?? 'native' }));
      }}
      onReceive={() => {
        nav.open('/receive');
      }}
      onHome={() => {
        nav.goTo('/');
      }}
    />
  );
}

export default function TokenRouteScreen() {
  return <AccountGate>{(account) => <TokenRoute account={account} />}</AccountGate>;
}
