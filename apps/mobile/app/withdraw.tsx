import { useLocalSearchParams } from 'expo-router';

import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { useNav } from '../src/nav/useNav';
import { AccountGate } from '../src/screens/AccountGate';
import { WithdrawScreen } from '../src/vaultbook/withdraw/WithdrawScreen';
import { useWallet } from '../src/wallet/context';

export default function WithdrawRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const camera = useCameraState();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <AccountGate>
      {(account) => (
        <WithdrawScreen
          vaultId={vault ?? ''}
          ownAddress={account.address}
          ownName={account.name}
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
      )}
    </AccountGate>
  );
}
