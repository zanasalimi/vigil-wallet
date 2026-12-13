import { useRouter } from 'expo-router';

import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { AccountGate } from '../src/screens/AccountGate';
import { ReleaseScreen } from '../src/vaults/ReleaseScreen';

export default function WithdrawRoute() {
  const router = useRouter();
  const camera = useCameraState();
  return (
    <AccountGate>
      {(account) => (
        <ReleaseScreen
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
