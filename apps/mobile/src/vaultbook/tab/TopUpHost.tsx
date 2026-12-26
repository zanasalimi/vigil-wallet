import { useCallback, useEffect, useState } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import { useVaultsService } from '../context';
import type { TopUpPlan, TopUpTarget } from '../service';
import { TopUpSheet, type TopUpStatus } from '../actions/TopUpSheet';

export interface TopUpHostProps {
  target: TopUpTarget;
  vaultName?: string;
  payerName?: string | null;
  symbol: string;
  decimals: number;
  onClose: () => void;
  onReceive: () => void;
}

function statusOf(reason: string | undefined): TopUpStatus {
  return reason === 'offline' || reason === 'sources-disagree' ? reason : 'error';
}

/** Reads what a top up needs, then sends it from this wallet through the service. */
export function TopUpHost({
  target,
  vaultName,
  payerName = null,
  symbol,
  decimals,
  onClose,
  onReceive,
}: TopUpHostProps) {
  const service = useVaultsService();
  const [plan, setPlan] = useState<TopUpPlan | null>(null);
  const [status, setStatus] = useState<TopUpStatus>('loading');
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: status === 'sending', attempt });

  const read = useCallback(() => {
    setStatus('loading');
    void service.topUpPlan(target).then((result) => {
      if (result.ok) {
        setPlan(result.value);
        setStatus('idle');
      } else {
        setStatus(statusOf(result.reason));
      }
    });
  }, [service, target]);
  useEffect(read, [read]);

  const finish = (result: { ok: boolean; reason?: string }) => {
    if (result.ok) onClose();
    else setStatus(statusOf(result.reason));
  };

  return (
    <TopUpSheet
      visible
      target={target.kind}
      {...(vaultName === undefined ? {} : { vaultName })}
      payerName={payerName}
      symbol={symbol}
      decimals={decimals}
      plan={plan}
      status={status}
      phase={phase}
      onTopUp={(value) => {
        setStatus('sending');
        void service.topUp(target, value).then(finish);
      }}
      onReceive={onReceive}
      onReturnLeftover={() => {
        setStatus('sending');
        void service.returnLeftover(target.vaultId).then(finish);
      }}
      onRetry={read}
      onKeepWaiting={() => {
        setAttempt((current) => current + 1);
      }}
      onDismiss={onClose}
    />
  );
}
