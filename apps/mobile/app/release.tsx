import { useRouter } from 'expo-router';

import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { ReleaseScreen } from '../src/vaultbook/actions/ReleaseScreen';
import { useWallet } from '../src/wallet/context';

export default function ReleaseRoute() {
  const router = useRouter();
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
        router.back();
      }}
    />
  );
}
