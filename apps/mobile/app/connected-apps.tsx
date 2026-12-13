import { useRouter } from 'expo-router';

import { Toast } from '../src/components/Toast';
import { useConnectedApps } from '../src/walletconnect/useConnectedApps';
import { ConnectedApps } from '../src/walletconnect/ui/ConnectedApps';

export default function ConnectedAppsRoute() {
  const router = useRouter();
  const { sessions, relay, now, disconnect, disconnectAll, failure, dismissFailure } =
    useConnectedApps();
  return (
    <>
      <ConnectedApps
        sessions={sessions}
        now={now}
        state={relay}
        onConnectApp={() => {
          router.push('/scan');
        }}
        onDisconnect={disconnect}
        onDisconnectAll={disconnectAll}
      />
      <Toast visible={failure !== null} message={failure ?? ''} onDismiss={dismissFailure} />
    </>
  );
}
