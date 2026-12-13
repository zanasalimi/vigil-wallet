import { useEffect, useMemo, useState } from 'react';

import { chainById } from '../chains/chains';
import { PairingScreen } from '../pairing/PairingScreen';
import type { FrameScanProps } from '../pairing/FrameScan';
import { useSecureScreen } from '../shell/useSecureScreen';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { createReplaceController } from './replace';
import { ReplaceView } from './ReplaceView';
import { useRemaining } from './useRemaining';
import { vaultChainId } from './useVault';

export interface ReplaceScreenProps extends Pick<
  FrameScanProps,
  'permission' | 'onRequestPermission' | 'renderCamera'
> {
  account: WalletAccount;
  onClose: () => void;
}

/**
 * Replacing the guardian, in the order the signer needs: the new phone pairs first and waits beside the
 * pairing in force, then the old guardian approves its own replacement. The request and its answer cross
 * on screen-secured pages.
 */
export function ReplaceScreen({ account, onClose, ...camera }: ReplaceScreenProps) {
  const wallet = useWallet();
  useSecureScreen(wallet.vault);
  // The signer is the only place that knows whether a replacement guardian is paired.
  const [paired, setPaired] = useState(() => wallet.vault.paired());
  // A new pairing overwrites the waiting successor in the signer, so a lost or reset phone is
  // never a dead end.
  const [pairingAgain, setPairingAgain] = useState(false);

  if (
    pairingAgain ||
    paired.successor === null ||
    paired.successor === undefined ||
    paired.peer === null
  ) {
    return (
      <PairingScreen
        role="main"
        account={account.signer.kind === 'derived' ? account.signer.index : 0}
        hours={48}
        replacement
        permission={camera.permission}
        onRequestPermission={camera.onRequestPermission}
        renderCamera={camera.renderCamera}
        onFinished={() => {
          setPairingAgain(false);
          setPaired(wallet.vault.paired());
        }}
        onClose={
          pairingAgain
            ? () => {
                setPairingAgain(false);
              }
            : onClose
        }
      />
    );
  }
  return (
    <Replacing
      account={account}
      oldLabel={paired.peer.peerLabel}
      newLabel={paired.successor.peerLabel}
      onPairAgain={() => {
        setPairingAgain(true);
      }}
      onClose={onClose}
      {...camera}
    />
  );
}

function Replacing({
  account,
  oldLabel,
  newLabel,
  onPairAgain,
  onClose,
  ...camera
}: ReplaceScreenProps & { oldLabel: string; newLabel: string; onPairAgain: () => void }) {
  const wallet = useWallet();
  const chain = chainById(vaultChainId);
  const controller = useMemo(
    () =>
      createReplaceController({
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
  // Leaving drops a request still waiting; the old guardian's copy lapses on its own.
  useEffect(() => controller.cancel, [controller]);

  return (
    <ReplaceView
      state={state}
      oldLabel={oldLabel}
      newLabel={newLabel}
      remainingMs={remainingMs}
      offline={offline}
      permission={camera.permission}
      onRequestPermission={camera.onRequestPermission}
      renderCamera={camera.renderCamera}
      onOpenSettings={wallet.platform.openSystemSettings}
      readText={wallet.platform.readText}
      onStart={() => {
        void controller.start();
      }}
      onPairAgain={onPairAgain}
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
