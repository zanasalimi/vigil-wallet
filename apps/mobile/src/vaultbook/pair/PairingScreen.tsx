import type { WalletId } from '../../signing/signer';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { haptic } from '../../components/haptics';
import { useSlowOp } from '../../components/useSlowOp';
import type { CameraPermission } from '../../pairing/camera';
import { useOffline } from '../../shell/useOffline';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { useVaultsService } from '../context';
import type { DelayHours, PairingFlow, PairingInput, PairingKind, PairingState } from '../service';
import { OwnerNameStep } from './OwnerNameStep';
import { PairingView } from './PairingView';

export interface PairingScreenProps {
  kind: PairingKind;
  /** Owner side: the waiting time chosen when the vault was set up. */
  hours?: DelayHours;
  /** Owner side: the wallet the vault is made with, when the person chose one. */
  owner?: WalletId;
  /** Replace: the vault whose guardian changes, and the name this owner shows. */
  vaultId?: string;
  defaultVaultName: string;
  entry?: 'scan' | 'code';
  permission: CameraPermission;
  onRequestPermission: () => void;
  onOpenSettings: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  readText: () => Promise<string>;
  shareText: (text: string) => void;
  nowMs: () => number;
  onClose: () => void;
  /** `vaultId` is set when a replacement ends: the vault now lives under the new guardian's pairing. */
  onDone: (vaultId?: string) => void;
}

/** Runs one pairing flow: asks for the owner's name first, then follows the flow's own steps. */
export function PairingScreen(props: PairingScreenProps) {
  const service = useVaultsService();
  const { vault } = useWallet();
  useSecureScreen(vault);
  const connected = !useOffline();
  const { kind } = props;
  const [names, setNames] = useState<{ ownerName: string; vaultName: string } | null>(null);
  const [round, setRound] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [flow, setFlow] = useState<PairingFlow | null>(null);
  const [state, setState] = useState<PairingState | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const live = useRef<{ flow: PairingFlow; state: PairingState | null } | null>(null);

  const input = useCallback((): PairingInput | null => {
    if (kind === 'guardian') return { kind: 'guardian' };
    if (names === null) return null;
    if (kind === 'owner') {
      return {
        kind: 'owner',
        ownerName: names.ownerName,
        vaultName: names.vaultName,
        hours: props.hours ?? 48,
        ...(props.owner === undefined ? {} : { owner: props.owner }),
      };
    }
    return { kind: 'replace', vaultId: props.vaultId ?? '', ownerName: names.ownerName };
  }, [kind, names, props.hours, props.owner, props.vaultId]);

  useEffect(() => {
    const wanted = input();
    if (wanted === null) return undefined;
    const started = service.startPairing(wanted);
    live.current = { flow: started, state: started.state() };
    setFlow(started);
    setState(started.state());
    const stop = started.subscribe(() => {
      const next = started.state();
      if (live.current !== null) live.current.state = next;
      setState(next);
      setUnreadable(false);
    });
    return () => {
      stop();
      // A pairing that did not finish is thrown away when the screen goes, locked or not.
      const last = live.current?.state;
      if (
        last === null ||
        last === undefined ||
        (last.step !== 'done' && last.step !== 'stopped')
      ) {
        started.cancel();
      }
    };
  }, [service, input, round]);

  const waiting =
    state !== null &&
    (state.step === 'show' ||
      state.step === 'scan' ||
      state.step === 'compare' ||
      state.step === 'replacing' ||
      (state.step === 'confirm' && state.busy));
  const phase = useSlowOp({ running: waiting, attempt });

  if (kind !== 'guardian' && names === null) {
    return (
      <OwnerNameStep
        kind={kind}
        hasVaultName={kind === 'owner'}
        defaultVaultName={props.defaultVaultName}
        onSubmit={setNames}
        onClose={props.onClose}
      />
    );
  }
  const done = state !== null && state.step === 'done' ? state : null;
  const peerName = done?.peerName;
  return (
    <PairingView
      kind={kind}
      {...(props.entry === undefined ? {} : { entry: props.entry })}
      state={flow === null ? null : state}
      {...(peerName === undefined ? {} : { peerName })}
      permission={props.permission}
      onRequestPermission={props.onRequestPermission}
      onOpenSettings={props.onOpenSettings}
      renderCamera={props.renderCamera}
      readText={props.readText}
      nowMs={props.nowMs}
      onShare={props.shareText}
      phase={phase}
      connected={connected}
      unreadable={unreadable}
      onFeed={(text) => {
        const refused = flow?.feed(text) === 'invalid';
        if (refused && !unreadable) haptic('warning');
        setUnreadable(refused);
      }}
      onNext={() => {
        flow?.next();
      }}
      onConfirm={() => {
        flow?.confirm();
      }}
      onLeave={() => {
        flow?.cancel();
        props.onClose();
      }}
      onRestart={() => {
        flow?.cancel();
        setRound((value) => value + 1);
      }}
      onKeepWaiting={() => {
        setAttempt((value) => value + 1);
      }}
      onDone={() => {
        props.onDone(done?.vaultId);
      }}
    />
  );
}
