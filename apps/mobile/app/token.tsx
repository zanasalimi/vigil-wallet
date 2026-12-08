import { useLocalSearchParams, useRouter } from 'expo-router';

import { useHomeData } from '../src/home/useHomeData';
import { AccountGate } from '../src/screens/AccountGate';
import { TokenDetailScreen } from '../src/screens/TokenDetailScreen';
import type { WalletAccount } from '../src/wallet/services';

function TokenRoute({ account }: { account: WalletAccount }) {
  const router = useRouter();
  const params = useLocalSearchParams<{ chainId: string; token: string }>();
  const { model } = useHomeData(account.address);
  const row = model.rows
    .concat(model.hidden)
    .find(
      (entry) =>
        String(entry.chainId) === params.chainId &&
        (entry.token ?? 'native').toLowerCase() === params.token.toLowerCase(),
    );
  if (row === undefined) return null;
  return (
    <TokenDetailScreen
      account={account}
      row={row}
      onBack={() => {
        router.back();
      }}
      onSend={() => {
        router.push({ pathname: '/send', params: { token: row.token ?? 'native' } });
      }}
      onReceive={() => {
        router.push('/receive');
      }}
    />
  );
}

export default function TokenRouteScreen() {
  return <AccountGate>{(account) => <TokenRoute account={account} />}</AccountGate>;
}
