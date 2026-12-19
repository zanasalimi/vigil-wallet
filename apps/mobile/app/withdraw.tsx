import { useLocalSearchParams } from 'expo-router';

import { useNav } from '../src/nav/useNav';
import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { AccountGate } from '../src/screens/AccountGate';
import { WithdrawScreen } from '../src/vaultbook/withdraw/WithdrawScreen';
import { useWallet } from '../src/wallet/context';

export default function WithdrawRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const camera = useCameraState();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <AccountGate as="signing">
      {(account) => (
        <WithdrawScreen
          vaultId={vault ?? ''}
          ownAddress={account.address}
          ownName={account.name}
          releaseNow={{
            permission: camera.permission,
            onRequestPermission: camera.request,
            renderCamera: renderQrCamera,
            readText: () => wallet.platform.readText(),
            onCopy: (text) => {
              void wallet.platform.copyText(text);
            },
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
