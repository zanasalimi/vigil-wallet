import { useCallback, useEffect, useState } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useRemaining } from '../../vaults/useRemaining';
import { useWallet } from '../../wallet/context';
import { useVaultsService } from '../context';
import type { HandoverCode } from '../service';
import type { FailReason } from '../types';
import { HandoverView } from './HandoverView';

export interface HandoverScreenProps {
  vaultId: string;
  onShare: (text: string) => void;
  onClose: () => void;
}

/** Makes the code once per visit, blocks screenshots while it is shown and drops it on leaving. */
export function HandoverScreen({ vaultId, onShare, onClose }: HandoverScreenProps) {
  const wallet = useWallet();
  const service = useVaultsService();
  useSecureScreen(wallet.vault);
  const [code, setCode] = useState<HandoverCode | null>(null);
  const [error, setError] = useState<FailReason | null>(null);
  const [round, setRound] = useState(0);
  const phase = useSlowOp({ running: code === null && error === null, attempt: round });

  useEffect(() => {
    let current = true;
    void service.handoverCode(vaultId).then((result) => {
      if (!current) return;
      if (result.ok) setCode(result.value);
      else setError(result.reason);
    });
    return () => {
      current = false;
    };
  }, [service, vaultId, round]);

  const noop = useCallback(() => undefined, []);
  const leftMs = useRemaining(code === null ? null : code.expiresAt * 1000, wallet.nowMs, noop);
  const secondsLeft = Math.floor(leftMs / 1000);

  const again = () => {
    setCode(null);
    setError(null);
    setRound((value) => value + 1);
  };
  return (
    <HandoverView
      state={
        error !== null
          ? { status: 'error', reason: error }
          : code === null
            ? { status: 'loading' }
            : { status: 'ready', code, secondsLeft }
      }
      phase={phase}
      onNewCode={again}
      onRetry={again}
      onShare={onShare}
      onClose={onClose}
    />
  );
}
