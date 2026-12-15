import { useRouter } from 'expo-router';

import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { RestoreScreen } from '../src/vaultbook/actions/RestoreScreen';

export default function GuardianRestoreRoute() {
  const router = useRouter();
  const camera = useCameraState();
  return (
    <RestoreScreen
      permission={camera.permission}
      onRequestPermission={camera.request}
      renderCamera={renderQrCamera}
      onJoinNew={() => {
        router.replace({ pathname: '/pair', params: { role: 'guardian' } });
      }}
      onClose={() => {
        router.replace('/');
      }}
    />
  );
}
