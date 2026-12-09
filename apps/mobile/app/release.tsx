import { useRouter } from 'expo-router';

import { GuardianReleaseScreen } from '../src/guardian/ReleaseScreen';
import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { AccountGate } from '../src/screens/AccountGate';

export default function ReleaseRoute() {
  const router = useRouter();
  const camera = useCameraState();
  return (
    <AccountGate>
      {(account) => (
        <GuardianReleaseScreen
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
