import { useRouter } from 'expo-router';

import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { RestoreScreen } from '../src/vaultbook/actions/RestoreScreen';
import { useWallet } from '../src/wallet/context';

export default function GuardianRestoreRoute() {
  const router = useRouter();
  const wallet = useWallet();
  const camera = useCameraState();
  return (
    <RestoreScreen
      permission={camera.permission}
      onRequestPermission={camera.request}
      renderCamera={renderQrCamera}
      readText={() => wallet.platform.readText()}
      onJoinNew={() => {
        router.replace({ pathname: '/pair', params: { role: 'guardian' } });
      }}
      onClose={() => {
        router.replace('/');
      }}
    />
  );
}
