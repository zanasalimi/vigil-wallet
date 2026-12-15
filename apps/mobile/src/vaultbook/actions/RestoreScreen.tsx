import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import type { CameraPermission } from '../../pairing/camera';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { useVaultsService, useVaultsSnapshot } from '../context';
import type { FailReason } from '../types';
import { RestoreView, type RestoreStage } from './RestoreView';

export interface RestoreScreenProps {
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  readText: () => Promise<string>;
  /** Opens the join flow for a vault that no longer lists this phone's key. */
  onJoinNew: () => void;
  onClose: () => void;
}

const checking: RestoreStage = {
  kind: 'checking',
  found: 'loading',
  key: 'loading',
  listed: 'loading',
};

function failed(reason: FailReason): RestoreStage {
  if (reason === 'guarding-full') return { kind: 'full' };
  if (reason === 'offline') return { kind: 'offline' };
  if (reason === 'invalid') return { kind: 'invalid' };
  return { kind: 'declined', ownerName: 'The owner' };
}

/** Guards a vault again on a new phone: guardian words if needed, then the vault code. */
export function RestoreScreen(props: RestoreScreenProps) {
  const wallet = useWallet();
  const service = useVaultsService();
  const { state } = useVaultsSnapshot();
  useSecureScreen(wallet.vault);
  const [stage, setStage] = useState<RestoreStage>({ kind: 'scan' });
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: stage.kind === 'checking', attempt });

  useEffect(() => {
    let live = true;
    void service.restoreNeedsWords().then((needs) => {
      if (live && needs) setStage({ kind: 'words' });
    });
    return () => {
      live = false;
    };
  }, [service]);

  const limits = state.status === 'ready' ? state.snapshot.limits : null;
  return (
    <RestoreView
      stage={stage}
      permission={props.permission}
      onRequestPermission={props.onRequestPermission}
      renderCamera={props.renderCamera}
      readText={props.readText}
      onParts={(parts) => {
        if (stage.kind !== 'scan') return;
        setStage(checking);
        void service.restoreVault(parts).then((result) => {
          setStage(
            result.ok ? { kind: 'done', ownerName: result.value.ownerName } : failed(result.reason),
          );
        });
      }}
      maxGuarded={limits?.guarded ?? 0}
      phase={phase}
      onWords={() => {
        void service.restoreGuardianWords().then((result) => {
          if (result === 'restored') setStage({ kind: 'scan' });
          else if (result !== 'cancelled') {
            setStage({
              kind: 'words',
              problem: result === 'failed' ? 'failed' : 'guarding-active',
            });
          }
        });
      }}
      onRetry={() => {
        setStage({ kind: 'scan' });
      }}
      onScanAgain={() => {
        setStage({ kind: 'scan' });
      }}
      onJoinNew={props.onJoinNew}
      onKeepWaiting={() => {
        setAttempt((value) => value + 1);
      }}
      onCancel={() => {
        setStage({ kind: 'scan' });
      }}
      onClose={props.onClose}
    />
  );
}
