import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { AddVaultScreen } from '../src/vaultbook/add/AddVaultScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';
import { useWallet } from '../src/wallet/context';

export default function AddVaultRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const camera = useCameraState();
  return (
    <AddVaultScreen
      permission={camera.permission}
      onRequestPermission={camera.request}
      renderCamera={renderQrCamera}
      readText={() => wallet.platform.readText()}
      onFinish={() => {
        nav.replace('/');
      }}
      onOpenWallet={(id) => {
        nav.open(withParams('/wallet', { id: String(id) }));
      }}
      onBack={() => {
        nav.back();
      }}
    />
  );
}
