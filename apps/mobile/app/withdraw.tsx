import { useLocalSearchParams, useRouter } from 'expo-router';

import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { WithdrawScreen } from '../src/vaultbook/withdraw/WithdrawScreen';
import { useWallet } from '../src/wallet/context';

export default function WithdrawRoute() {
  const router = useRouter();
  const wallet = useWallet();
  const camera = useCameraState();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <WithdrawScreen
      vaultId={vault ?? ''}
      permission={camera.permission}
      onRequestPermission={camera.request}
      renderCamera={renderQrCamera}
      readText={() => wallet.platform.readText()}
      onShare={(text) => {
        void wallet.platform.shareText(text);
      }}
      onReceive={() => {
        router.push('/receive');
      }}
      onClose={() => {
        router.back();
      }}
    />
  );
}
