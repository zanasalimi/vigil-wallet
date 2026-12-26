import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler } from 'react-native';

import { useSlowOp } from '../../components/useSlowOp';
import { formatBalance } from '../../money/amount';
import type { CameraPermission } from '../../pairing/camera';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { useVaultsService } from '../context';
import type { FailReason } from '../types';
import { useNowSeconds } from '../useNowSeconds';
import { EarlyReleaseView, type EarlyStage } from './EarlyReleaseView';

const secondMs = 1000;

/** What the service sends back for a scan that is not the guardian's answer, which leaves the request open. */
const rescan: readonly FailReason[] = ['invalid', 'offline'];

type Phase =
  | { kind: 'intro'; problem: FailReason | null }
  | { kind: 'signing' }
  | { kind: 'show'; parts: readonly string[]; expiresAt: number }
  | { kind: 'scan'; parts: readonly string[]; expiresAt: number; problem: FailReason | null }
  | { kind: 'checking' }
  | { kind: 'done' }
  | { kind: 'expired'; parts: readonly string[] }
  | { kind: 'failed'; reason: FailReason; parts: readonly string[] };

export interface EarlyReleaseFlowProps {
  vaultId: string;
  value: bigint;
  /** The wallet the money goes to: the same address the withdrawal being reviewed names. */
  to: string;
  guardianName: string;
  walletName: string;
  symbol: string;
  decimals: number;
  hours: number;
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  readText: () => Promise<string>;
  onCopy: (text: string) => void;
  nowMs: () => number;
  onDone: () => void;
  onBack: () => void;
  /** Tells the route to switch off the iOS swipe-back while a signature or a send is in flight. */
  onLockBack?: (locked: boolean) => void;
}

/**
 * Drives the release from this phone. It signs once per hold, and "approved" is only shown after
 * the service has seen the release mined, never on the guardian's answer alone.
 */
export function EarlyReleaseFlow(props: EarlyReleaseFlowProps) {
  const wallet = useWallet();
  const service = useVaultsService();
  useSecureScreen(wallet.vault);
  const [phase, setPhase] = useState<Phase>({ kind: 'intro', problem: null });
  const [attempt, setAttempt] = useState(0);
  const signing = useRef(false);
  const now = useNowSeconds(props.nowMs, secondMs);
  const slow = useSlowOp({ running: phase.kind === 'checking', attempt });
  const { vaultId, value, to, onLockBack } = props;
  // Leaving mid-send would hide a release that may still land, so Back waits for the answer.
  const locked = phase.kind === 'signing' || phase.kind === 'checking';
  useEffect(() => {
    if (!locked) return undefined;
    onLockBack?.(true);
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => {
      subscription.remove();
      onLockBack?.(false);
    };
  }, [locked, onLockBack]);

  const sign = () => {
    // A hold fires once, but a second one while the sheet is open must never sign a second request.
    if (signing.current) return;
    signing.current = true;
    setPhase({ kind: 'signing' });
    void service.startEarlyRelease(vaultId, value, to).then((result) => {
      signing.current = false;
      setPhase(
        result.ok
          ? { kind: 'show', parts: result.value.parts, expiresAt: result.value.expiresAt }
          : { kind: 'intro', problem: result.reason },
      );
    });
  };

  const answer = (parts: readonly string[], from: Extract<Phase, { kind: 'scan' }>) => {
    setAttempt((count) => count + 1);
    setPhase({ kind: 'checking' });
    void service.finishEarlyRelease(parts).then((result) => {
      if (result.ok) {
        setPhase({ kind: 'done' });
        return;
      }
      if (result.reason === 'expired') {
        setPhase({ kind: 'expired', parts: from.parts });
        return;
      }
      setPhase(
        rescan.includes(result.reason)
          ? { ...from, problem: result.reason }
          : { kind: 'failed', reason: result.reason, parts: from.parts },
      );
    });
  };

  const stage: EarlyStage = (() => {
    switch (phase.kind) {
      case 'intro':
      case 'signing':
      case 'done':
      case 'expired':
      case 'failed':
        return phase;
      // Once the window ends the code is dead on both phones, so the page says so without a tap.
      case 'show':
        return now >= phase.expiresAt
          ? { kind: 'expired', parts: phase.parts }
          : { kind: 'show', parts: phase.parts, secondsLeft: phase.expiresAt - now };
      case 'scan':
        return now >= phase.expiresAt
          ? { kind: 'expired', parts: phase.parts }
          : { kind: 'scan', secondsLeft: phase.expiresAt - now, problem: phase.problem };
      case 'checking':
        return { kind: 'checking' };
    }
  })();

  return (
    <EarlyReleaseView
      stage={stage}
      guardianName={props.guardianName}
      walletName={props.walletName}
      amount={`${formatBalance(value, props.decimals, props.symbol)} ${props.symbol}`}
      hours={props.hours}
      phase={slow}
      permission={props.permission}
      onRequestPermission={props.onRequestPermission}
      renderCamera={props.renderCamera}
      readText={props.readText}
      onSign={sign}
      onCopy={() => {
        if (phase.kind === 'show') props.onCopy(phase.parts.join('\n'));
      }}
      onNewCode={sign}
      onScanAnswer={() => {
        if (phase.kind === 'show') {
          setPhase({ kind: 'scan', parts: phase.parts, expiresAt: phase.expiresAt, problem: null });
        }
      }}
      onShowCode={() => {
        if (phase.kind === 'scan') {
          setPhase({ kind: 'show', parts: phase.parts, expiresAt: phase.expiresAt });
        }
      }}
      onParts={(parts) => {
        if (phase.kind === 'scan') answer(parts, phase);
      }}
      onRetry={() => {
        setPhase({ kind: 'intro', problem: null });
      }}
      onDone={props.onDone}
      onBack={props.onBack}
    />
  );
}
