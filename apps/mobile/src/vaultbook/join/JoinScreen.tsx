import { useState } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import { useVaultsService, useVaultsSnapshot } from '../context';
import { JoinView, type JoinStatus } from './JoinView';

export interface JoinScreenProps {
  /** Goes on to the pairing screen, which scans or takes a typed code. */
  onProceed: (entry: 'scan' | 'code') => void;
  onClose: () => void;
}

/**
 * Guards the start of joining. The guardian words must have passed their check first, and
 * cancelling that window joins nothing, so no pairing window opens before it.
 */
export function JoinScreen({ onProceed, onClose }: JoinScreenProps) {
  const service = useVaultsService();
  const { state, reload } = useVaultsSnapshot();
  const [status, setStatus] = useState<JoinStatus>({ kind: 'idle' });
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: status.kind === 'gate', attempt });
  const snapshot = state.status === 'ready' ? state.snapshot : null;
  const max = snapshot?.limits.guarded ?? 0;
  const offline = snapshot?.offline === true;

  const start = async (entry: 'scan' | 'code'): Promise<void> => {
    if (snapshot !== null && snapshot.guarded.length >= snapshot.limits.guarded) {
      setStatus({ kind: 'error', reason: 'guarding-full' });
      return;
    }
    setStatus({ kind: 'gate' });
    setAttempt((value) => value + 1);
    if (!(await service.guardianWordsChecked())) {
      const result = await service.guardianWords();
      if (result === 'cancelled') {
        setStatus({ kind: 'cancelled' });
        return;
      }
      if (result === 'failed') {
        setStatus({ kind: 'error', reason: 'unknown' });
        return;
      }
    }
    setStatus({ kind: 'idle' });
    onProceed(entry);
  };

  return (
    <JoinView
      status={status}
      max={max}
      phase={phase}
      offline={offline}
      onScan={() => {
        void start('scan');
      }}
      onEnter={() => {
        void start('code');
      }}
      onRetry={() => {
        setStatus({ kind: 'idle' });
        reload();
      }}
      onClose={onClose}
    />
  );
}
