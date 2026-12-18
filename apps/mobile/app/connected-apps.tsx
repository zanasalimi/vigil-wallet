import { useCameraPermissions } from 'expo-camera';

import { Toast } from '../src/components/Toast';
import { useWallet } from '../src/wallet/context';
import { useWallets } from '../src/wallet/useWallets';
import { ConnectedApps } from '../src/walletconnect/ui/ConnectedApps';
import { useConnectedApps } from '../src/walletconnect/useConnectedApps';
import { useNav } from '../src/nav/useNav';

export default function ConnectedAppsRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const [permission] = useCameraPermissions();
  const data = useConnectedApps();
  const { state: wallets } = useWallets();
  const listed = wallets.status === 'ready' ? wallets.wallets : [];
  return (
    <>
      <ConnectedApps
        status={data.status}
        sessions={data.sessions}
        walletName={(session) =>
          listed.find((entry) => entry.id === session.walletId)?.name ?? null
        }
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
