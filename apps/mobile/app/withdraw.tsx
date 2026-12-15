import { useLocalSearchParams } from 'expo-router';

import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { WithdrawScreen } from '../src/vaultbook/withdraw/WithdrawScreen';
import { useNav } from '../src/nav/useNav';
import { useWallet } from '../src/wallet/context';

export default function WithdrawRoute() {
  const nav = useNav();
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
        nav.open('/receive');
      }}
      onClose={() => {
        nav.back();
      }}
    />
  );
}
