import { useLocalSearchParams } from 'expo-router';

import { useAlerts } from '../src/alerts/useAlerts';
import { walletOfAlert } from '../src/alerts/alertWallet';
import { EmptyState } from '../src/components/EmptyState';
import { copy } from '../src/copy/copy';
import { AccountGate } from '../src/screens/AccountGate';
import { AlertDetailScreen } from '../src/screens/AlertDetailScreen';
import { Screen } from '../src/screens/Screen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';
import { useAccounts, useWallet } from '../src/wallet/context';
import { useWallets } from '../src/wallet/useWallets';

export default function AlertRoute() {
  const nav = useNav();
  const { key } = useLocalSearchParams<{ key: string }>();
  const wallet = useWallet();
  const { data } = useAlerts();
  const accounts = useAccounts();
  const { state } = useWallets();
  const alert = data.items.find((item) => item.key === key);
  const back = () => {
    nav.back();
  };
  const screen = (account: Parameters<typeof AlertDetailScreen>[0]['account']) => (
    <AlertDetailScreen
      account={account}
      walletShown={
        alert?.role === 'spender' && state.status === 'ready'
          ? (state.wallets.find((entry) => entry.id === account.walletId) ?? null)
          : null
      }
      alertKey={key}
      onBack={back}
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
  );
  if (alert?.role !== 'spender') {
    // Not about a wallet: the alert is shown as it is, with no wallet named and nothing to revoke.
    return <AccountGate as="signing">{(account) => screen(account)}</AccountGate>;
  }
  if (accounts.status !== 'ready') return <AccountGate>{(account) => screen(account)}</AccountGate>;
  const own = walletOfAlert(alert, accounts.accounts, wallet.persona.get());
  if (own === null) {
    return (
      <Screen onBack={back}>
        <EmptyState mood="warn" title={copy.account.unavailable} body="" testID="no-account" />
      </Screen>
    );
  }
  return screen(own);
}
