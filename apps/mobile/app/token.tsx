import { useLocalSearchParams } from 'expo-router';

import { useHomeData } from '../src/home/useHomeData';
import { AccountGate } from '../src/screens/AccountGate';
import { TokenDetailScreen } from '../src/screens/TokenDetailScreen';
import type { WalletAccount } from '../src/wallet/services';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';
import { useWallet } from '../src/wallet/context';
import { setActiveChain } from '../src/wallet/settings';

function TokenRoute({ account }: { account: WalletAccount }) {
  const nav = useNav();
  const wallet = useWallet();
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
        // Send works on the open network, so a token held elsewhere must switch it first.
        if (row !== undefined) {
          const { chainId } = row;
          wallet.settings.set((value) => setActiveChain(value, chainId));
        }
        nav.open(withParams('/send', { token: row?.token ?? 'native' }));
      }}
      onReceive={() => {
        nav.open('/receive');
      }}
      onApprovals={() => {
        nav.goTo('/approvals');
      }}
      onHistory={() => {
        nav.open('/history');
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
