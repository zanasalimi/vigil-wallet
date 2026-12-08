import { useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';

import type { PairRole } from '../../modules/signer';
import { chainById } from '../chains/chains';
import { useSecureScreen } from '../shell/useSecureScreen';
import { useStore } from '../store/store';
import { secondsPerHour, type CooldownHours } from '../vaults/types';
import { vaultChainId } from '../vaults/useVault';
import { useWallet } from '../wallet/context';
import { createPairingController, type PairingResult } from './controller';
import { encodePlan } from './frames';
import { deviceLabel } from './label';
import { PairingView, type CameraPermission } from './PairingView';

/** What a delay choice means for the vault the two phones will build: it expires a week on. */
const expirationSecs = 604_800;

export interface PairingScreenProps {
  role: PairRole;
  /** The owner phone's account index; always 0 on a guardian. */
  account: number;
  /** The waiting time the owner proposes. Unused on a guardian, which learns it from the owner. */
  hours: CooldownHours;
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  onFinished: (result: PairingResult) => void;
  onClose: () => void;
}

/** One pairing, from the first frame to the joined vault. The exchange itself runs in the signer. */
export function PairingScreen(props: PairingScreenProps) {
  const wallet = useWallet();
  const { vault } = wallet;
  useSecureScreen(vault);
  const finished = useRef(props.onFinished);
  finished.current = props.onFinished;

  const controller = useMemo(
    () =>
      createPairingController({
        role: props.role,
        label: deviceLabel(),
        account: props.account,
        settings:
          props.role === 'main'
            ? {
                chainId: String(chainById(vaultChainId).id),
                cooldownSecs: props.hours * secondsPerHour,
                expirationSecs,
              }
            : null,
        port: {
          begin: vault.pairBegin,
          frames: vault.pairFrames,
          accept: vault.pairAccept,
          code: vault.pairCode,
          confirm: vault.pairConfirm,
          join: vault.pairJoin,
          cancel: vault.pairCancel,
        },
        encodePlan,
        randomSalt: wallet.randomSalt,
      }),
    [props.role, props.account, props.hours, vault, wallet.randomSalt],
  );
  const state = useStore(controller.state, (value) => value);
  const offline = useStore(wallet.connectivity, (value) => value.offline);

  useEffect(() => {
    void controller.start();
    return () => {
      void vault.pairCancel();
    };
  }, [controller, vault]);

  useEffect(() => {
    if (state.kind === 'done') finished.current(state.result);
  }, [state]);

  async function paste(): Promise<void> {
    const text = await wallet.platform.readText();
    // A frame is several lines or words; each is one part and the collector checks its shape.
    for (const part of text.split(/\s+/)) await controller.feed(part);
  }

  return (
    <PairingView
      role={props.role}
      state={state}
      permission={props.permission}
      offline={offline}
      onRequestPermission={props.onRequestPermission}
      onOpenSettings={wallet.platform.openSystemSettings}
      onNext={controller.next}
      onCode={(text) => {
        void controller.feed(text);
      }}
      onPaste={() => {
        void paste();
      }}
      onConfirm={(matches) => {
        void controller.confirm(matches);
      }}
      onFinish={controller.finish}
      onRetry={() => {
        void controller.start();
      }}
      onCancel={() => {
        void controller.cancel().then(props.onClose);
      }}
      onClose={props.onClose}
      renderCamera={props.renderCamera}
    />
  );
}
