import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { ReleaseScreen } from '../src/vaultbook/actions/ReleaseScreen';
import { useWallet } from '../src/wallet/context';
import { useNav } from '../src/nav/useNav';

export default function ReleaseRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const camera = useCameraState();
  return (
    <ReleaseScreen
      permission={camera.permission}
      onRequestPermission={camera.request}
      renderCamera={renderQrCamera}
      readText={() => wallet.platform.readText()}
      onShare={(text) => {
        void wallet.platform.shareText(text);
      }}
      onClose={() => {
        nav.back();
      }}
    />
  );
}
