import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { RestoreScreen } from '../src/vaultbook/actions/RestoreScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';
import { useWallet } from '../src/wallet/context';

export default function GuardianRestoreRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const camera = useCameraState();
  return (
    <RestoreScreen
      permission={camera.permission}
      onRequestPermission={camera.request}
      renderCamera={renderQrCamera}
      readText={() => wallet.platform.readText()}
      onJoinNew={() => {
        nav.replace(withParams('/pair', { role: 'guardian' }));
      }}
      onClose={() => {
        nav.replace('/');
      }}
    />
  );
}
