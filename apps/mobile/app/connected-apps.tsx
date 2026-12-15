import { useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';

import { Toast } from '../src/components/Toast';
import { useWallet } from '../src/wallet/context';
import { ConnectedApps } from '../src/walletconnect/ui/ConnectedApps';
import { useConnectedApps } from '../src/walletconnect/useConnectedApps';

export default function ConnectedAppsRoute() {
  const router = useRouter();
  const wallet = useWallet();
  const [permission] = useCameraPermissions();
  const data = useConnectedApps();
  return (
    <>
      <ConnectedApps
        status={data.status}
        sessions={data.sessions}
        now={data.now}
        state={data.relay}
        waiting={data.waiting}
        disconnecting={data.disconnecting}
        disconnectingAll={data.disconnectingAll}
        camera={
          permission !== null && !permission.granted && !permission.canAskAgain ? 'denied' : 'ok'
        }
        onBack={() => {
          router.back();
        }}
        onScan={() => {
          router.push('/scan');
        }}
        onOpenSettings={wallet.platform.openSystemSettings}
        onRetry={data.retry}
        onDisconnect={data.disconnect}
        onDisconnectAll={data.disconnectAll}
        onDecline={data.decline}
      />
      <Toast
        visible={data.failure !== null}
        message={data.failure ?? ''}
        onDismiss={data.dismissFailure}
      />
    </>
  );
}
