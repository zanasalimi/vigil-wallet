import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import type { CameraPermission } from '../../pairing/camera';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { useVaultsService, useVaultsSnapshot } from '../context';
import { ReleaseView, type ReleaseStage } from './ReleaseView';

export interface ReleaseScreenProps {
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  readText: () => Promise<string>;
  onShare: (text: string) => void;
  onClose: () => void;
}

/** Reads the owner's request, then answers it once the guardian holds to release. */
export function ReleaseScreen(props: ReleaseScreenProps) {
  const wallet = useWallet();
  const service = useVaultsService();
  const { state } = useVaultsSnapshot();
  // Until the first read the native coin of the vault network is the only sensible guess.
  const network =
    state.status === 'ready' ? state.snapshot.network : { symbol: 'ETH', decimals: 18 };
  useSecureScreen(wallet.vault);
  const [stage, setStage] = useState<ReleaseStage>({ kind: 'scan' });
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(() => Math.floor(wallet.nowMs() / 1000));
  const phase = useSlowOp({
    running: stage.kind === 'verifying' || stage.kind === 'releasing',
    attempt,
  });

  useEffect(() => {
    if (stage.kind !== 'review') return undefined;
    const timer = setInterval(() => {
      setNow(Math.floor(wallet.nowMs() / 1000));
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [stage.kind, wallet]);

  const verify = (parts: readonly string[]) => {
    setStage({ kind: 'verifying' });
    void service.verifyReleaseRequest(parts).then((result) => {
      setNow(Math.floor(wallet.nowMs() / 1000));
      setStage(
        result.ok
          ? { kind: 'review', request: result.value }
          : { kind: 'error', reason: result.reason },
      );
    });
  };

  const expiresAt = stage.kind === 'review' ? stage.request.expiresAt : 0;
  return (
    <ReleaseView
      stage={stage}
      permission={props.permission}
      onRequestPermission={props.onRequestPermission}
      renderCamera={props.renderCamera}
      onParts={(parts) => {
        if (stage.kind === 'scan') verify(parts);
      }}
      readText={props.readText}
      symbol={network.symbol}
      decimals={network.decimals}
      secondsLeft={Math.max(0, expiresAt - now)}
      phase={phase}
      onRelease={() => {
        const replacement = stage.kind === 'review' && stage.request.kind === 'replacement';
        setStage({ kind: 'releasing' });
        void service.approveRelease().then((result) => {
          setStage(
            result.ok
              ? { kind: 'answer', frames: result.value }
              : { kind: 'error', reason: result.reason, replacement },
          );
        });
      }}
      onDecline={() => {
        service.declineRelease();
        props.onClose();
      }}
      onKeepWaiting={() => {
        setAttempt((value) => value + 1);
      }}
      onRetry={() => {
        setStage({ kind: 'scan' });
      }}
      onShare={props.onShare}
      onClose={props.onClose}
    />
  );
}
