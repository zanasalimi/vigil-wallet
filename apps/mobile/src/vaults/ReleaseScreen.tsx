import { useEffect, useMemo } from 'react';

import { chainById, nativeInfo } from '../chains/chains';
import type { FrameScanProps } from '../pairing/FrameScan';
import { useSecureScreen } from '../shell/useSecureScreen';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { createReleaseController } from './release';
import { ReleaseView } from './ReleaseView';
import { useRemaining } from './useRemaining';
import { vaultChainId } from './useVault';

export interface ReleaseScreenProps extends Pick<
  FrameScanProps,
  'permission' | 'onRequestPermission' | 'renderCamera'
> {
  account: WalletAccount;
  onClose: () => void;
}

/** The main phone's withdrawal with the guardian. The request and its answer cross on screen-secured pages. */
export function ReleaseScreen({ account, onClose, ...camera }: ReleaseScreenProps) {
  const wallet = useWallet();
  useSecureScreen(wallet.vault);
  const chain = chainById(vaultChainId);
  const native = nativeInfo(chain);
  const controller = useMemo(
    () =>
      createReleaseController({
        chain,
        account,
        access: wallet.access,
        vaultCore: wallet.vaultCore,
        vaultSigner: wallet.vaultSigner,
        signer: wallet.signer,
        persona: wallet.persona,
        pairing: wallet.vault,
        nowMs: wallet.nowMs,
      }),
    [chain, account, wallet],
  );
  const state = useStore(controller.state, (value) => value);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const expiresAtMs = state.stage.kind === 'waiting' ? state.stage.expiresAtMs : null;
  const remainingMs = useRemaining(expiresAtMs, wallet.nowMs, controller.expireIfDue);
  // Leaving drops a request still waiting; the guardian's copy lapses on its own.
  useEffect(() => controller.cancel, [controller]);

  return (
    <ReleaseView
      state={state}
      symbol={native.symbol}
      decimals={native.decimals}
      remainingMs={remainingMs}
      offline={offline}
      permission={camera.permission}
      onRequestPermission={camera.onRequestPermission}
      renderCamera={camera.renderCamera}
      onOpenSettings={wallet.platform.openSystemSettings}
      readText={wallet.platform.readText}
      onStart={(input) => {
        void controller.start({ ...input, data: '0x' });
      }}
      onAnswer={(parts) => {
        void controller.accept(parts);
      }}
      onShareFrames={(text) => {
        void wallet.platform.shareText(text);
      }}
      onCancel={() => {
        controller.cancel();
        onClose();
      }}
      onDismiss={controller.dismiss}
      onClose={onClose}
    />
  );
}
