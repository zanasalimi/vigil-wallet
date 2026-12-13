import { useRouter } from 'expo-router';

import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { AccountGate } from '../src/screens/AccountGate';
import { ReplaceScreen } from '../src/vaults/ReplaceScreen';

export default function ReplaceRoute() {
  const router = useRouter();
  const camera = useCameraState();
  return (
    <AccountGate>
      {(account) => (
        <ReplaceScreen
          account={account}
          permission={camera.permission}
          onRequestPermission={camera.request}
          renderCamera={renderQrCamera}
          onClose={() => {
            router.back();
          }}
        />
      )}
    </AccountGate>
  );
}
