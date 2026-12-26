import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { Linking } from 'react-native';

import { cooldownHandoff } from '../src/pairing/handoff';
import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import type { WalletId } from '../src/signing/signer';
import { PairingScreen } from '../src/vaultbook/pair/PairingScreen';
import { WalletChoiceGate } from '../src/wallet/WalletChoiceGate';
import { useWallet } from '../src/wallet/context';
import { useVaultEntries } from '../src/wallet/useHomeSelection';
import { freeVaultName } from '../src/wallet/vaultEntries';
import { withParams } from '../src/nav/routes';
import { useNav } from '../src/nav/useNav';

export default function PairRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const camera = useCameraState();
  const { role, entry, name } = useLocalSearchParams<{
    role?: string;
    entry?: string;
    name?: string;
  }>();
  const owner = role !== 'guardian';
  const vaults = useVaultEntries();
  // The waiting time comes from the choice made on the vault screen, never from a link or route
  // parameter, so opening this route directly cannot start a pairing for a delay nobody picked.
  const chosen = owner ? cooldownHandoff.peek() : null;
  useEffect(
    () => () => {
      cooldownHandoff.clear();
    },
    [],
  );
  if (owner && chosen === null) return <Redirect href="/vault" />;

  const close = () => {
    nav.back();
  };
  const screen = (walletId: WalletId | null) => (
    <>
      {/* Swiping back must not abandon a pairing half way. */}
      <Stack.Screen options={{ gestureEnabled: false }} />
      <PairingScreen
        kind={owner ? 'owner' : 'guardian'}
        {...(chosen === null ? {} : { hours: chosen })}
        {...(walletId === null ? {} : { owner: walletId })}
        {...(entry === 'code' ? { entry: 'code' as const } : {})}
        defaultVaultName={
          name === undefined || name === ''
            ? freeVaultName(vaults.map((entry) => entry.name))
            : name
        }
        permission={camera.permission}
        onRequestPermission={camera.request}
        onOpenSettings={() => {
          void Linking.openSettings();
        }}
        renderCamera={renderQrCamera}
        readText={() => wallet.platform.readText()}
        shareText={(text) => {
          void wallet.platform.shareText(text);
        }}
        nowMs={wallet.nowMs}
        onClose={close}
        onDone={close}
      />
    </>
  );
  return (
    <WalletChoiceGate
      variant="owner"
      needed={owner}
      onCancel={close}
      onOpenWallet={(id) => {
        nav.open(withParams('/wallet', { id: String(id) }));
      }}
    >
      {screen}
    </WalletChoiceGate>
  );
}
