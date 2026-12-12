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
  /** Main phone: pairs the guardian that is to replace the one in force; the vault terms are already fixed. */
  replacement?: boolean;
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
          props.role === 'main' && props.replacement !== true
            ? {
                chainId: String(chainById(vaultChainId).id),
                cooldownSecs: props.hours * secondsPerHour,
                expirationSecs,
              }
            : null,
        port: {
          begin: vault.pairBegin,
          beginReplacement: vault.pairBeginReplacement,
          frames: vault.pairFrames,
          accept: vault.pairAccept,
          compare: vault.pairCompare,
          plan: vault.pairPlan,
          join: vault.pairJoin,
          cancel: vault.pairCancel,
        },
        randomSalt: wallet.randomSalt,
        replacement: props.replacement === true,
      }),
    [props.role, props.account, props.hours, props.replacement, vault, wallet.randomSalt],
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

  // A frame is several lines or words; each is one part and the controller checks its shape.
  async function feedParts(parts: string[]): Promise<void> {
    for (const part of parts) await controller.feed(part);
  }

  return (
    <PairingView
      role={props.role}
      state={state}
      permission={props.permission}
      offline={offline}
      onRequestPermission={props.onRequestPermission}
      onOpenSettings={wallet.platform.openSystemSettings}
      onNext={() => {
        void controller.next();
      }}
      onCode={(text) => {
        void controller.feed(text);
      }}
      onShareFrames={(text) => {
        void wallet.platform.shareText(text);
      }}
      onParts={(parts) => {
        void feedParts(parts);
      }}
      readText={wallet.platform.readText}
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
