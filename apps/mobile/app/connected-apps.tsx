import { useCameraPermissions } from 'expo-camera';

import { Toast } from '../src/components/Toast';
import { useWallet } from '../src/wallet/context';
import { useHomeSelection } from '../src/wallet/useHomeSelection';
import { useWallets } from '../src/wallet/useWallets';
import { ConnectedApps } from '../src/walletconnect/ui/ConnectedApps';
import { useConnectedApps } from '../src/walletconnect/useConnectedApps';
import { useNav } from '../src/nav/useNav';

export default function ConnectedAppsRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const [permission] = useCameraPermissions();
  const data = useConnectedApps();
  const { state } = useWallets();
  const selection = useHomeSelection();
  // Only a wallet that can sign holds a connection, so a watch-only one would be an empty page.
  const wallets =
    state.status === 'ready'
      ? state.wallets.filter((wallet) => wallet.canSign)
      : state.status === 'unreadable'
        ? [state.first]
        : [];
  return (
    <>
      <ConnectedApps
        status={data.status}
        sessions={data.sessions}
        wallets={wallets}
        {...(selection === null ? {} : { activeWalletId: selection.lastWallet.id })}
        now={data.now}
        state={data.relay}
        waiting={data.waiting}
        handedOver={data.handedOver}
        disconnecting={data.disconnecting}
        disconnectingAll={data.disconnectingAll}
        camera={
          permission !== null && !permission.granted && !permission.canAskAgain ? 'denied' : 'ok'
        }
        onBack={() => {
          nav.back();
        }}
        onScan={() => {
          nav.open('/scan');
        }}
        onOpenSettings={wallet.platform.openSystemSettings}
        onRetry={data.retry}
        onDisconnect={data.disconnect}
        onDisconnectAll={data.disconnectAll}
        onDecline={data.decline}
        onRetryRead={data.retryRead}
      />
      <Toast
        visible={data.failure !== null}
        message={data.failure ?? ''}
        onDismiss={data.dismissFailure}
      />
    </>
  );
}
