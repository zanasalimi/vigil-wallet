import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback } from 'react';

import { useNav } from '../src/nav/useNav';
import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { AccountGate } from '../src/screens/AccountGate';
import { WithdrawScreen } from '../src/vaultbook/withdraw/WithdrawScreen';
import { useWallet } from '../src/wallet/context';

export default function WithdrawRoute() {
  const nav = useNav();
  const navigation = useNavigation();
  const lockBack = useCallback(
    (locked: boolean) => {
      navigation.setOptions({ gestureEnabled: !locked });
    },
    [navigation],
  );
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
            onLockBack: lockBack,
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
