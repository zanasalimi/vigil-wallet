import { useEffect, useMemo } from 'react';

import { chainById } from '../chains/chains';
import type { FrameScanProps } from '../pairing/FrameScan';
import { useSecureScreen } from '../shell/useSecureScreen';
import { useStore } from '../store/store';
import { vaultChainId } from '../vaults/useVault';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { createGuardianRelease } from './release';
import { GuardianReleaseView } from './ReleaseView';

export interface GuardianReleaseScreenProps extends Pick<
  FrameScanProps,
  'permission' | 'onRequestPermission' | 'renderCamera'
> {
  account: WalletAccount;
  onClose: () => void;
}

/** The guardian phone's side of a withdrawal: scan the request, approve on the native sheet, show the answer. */
export function GuardianReleaseScreen({ account, onClose, ...camera }: GuardianReleaseScreenProps) {
  const wallet = useWallet();
  useSecureScreen(wallet.vault);
  const release = useMemo(
    () =>
      createGuardianRelease({
        chain: chainById(vaultChainId),
        account,
        access: wallet.access,
        vaultCore: wallet.vaultCore,
        vaultSigner: wallet.vaultSigner,
        paired: wallet.vault.paired,
        pairing: wallet.vault,
      }),
    [account, wallet],
  );
  const state = useStore(release.state, (value) => value);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  useEffect(() => release.reset, [release]);

  return (
    <GuardianReleaseView
      state={state}
      offline={offline}
      permission={camera.permission}
      onRequestPermission={camera.onRequestPermission}
      renderCamera={camera.renderCamera}
      onOpenSettings={wallet.platform.openSystemSettings}
      readText={wallet.platform.readText}
      onRequest={(parts) => {
        void release.receive(parts);
      }}
      onApprove={() => {
        void release.approve();
      }}
      onDecline={release.decline}
      onShareFrames={(text) => {
        void wallet.platform.shareText(text);
      }}
      onReset={release.reset}
      onClose={onClose}
    />
  );
}
