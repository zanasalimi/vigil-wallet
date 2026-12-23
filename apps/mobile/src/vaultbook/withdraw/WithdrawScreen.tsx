import { useState } from 'react';
import { View } from 'react-native';

import { EmptyState } from '../../components/EmptyState';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { vaultTabCopy } from '../../copy/vaults';
import { Screen } from '../../screens/Screen';

import { useSlowOp } from '../../components/useSlowOp';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { vaultChainId } from '../network';
import { useVaultsService, useVaultsSnapshot } from '../context';
import type { WithdrawQuote } from '../service';
import {
  WithdrawView,
  type QuoteStatus,
  type ReleaseNowWiring,
  type StartStatus,
} from './WithdrawView';

export interface WithdrawScreenProps {
  vaultId: string;
  ownAddress: string;
  ownName: string;
  onReceive: () => void;
  onClose: () => void;
  /** Absent in a host with no camera, which leaves out releasing early. */
  releaseNow?: Omit<ReleaseNowWiring, 'vaultId'>;
}

/** Quotes and starts a withdrawal through the service; a started one is never retried on its own. */
export function WithdrawScreen(props: WithdrawScreenProps) {
  const { vaultId, onReceive, onClose } = props;
  const wallet = useWallet();
  useSecureScreen(wallet.vault);
  const service = useVaultsService();
  const { state, reload } = useVaultsSnapshot();
  const [quote, setQuote] = useState<QuoteStatus>({ status: 'idle' });
  const [start, setStart] = useState<StartStatus>({ status: 'idle' });
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: start.status === 'working', attempt });
  const snapshot = state.status === 'ready' ? state.snapshot : null;
  const vault = snapshot?.owned.find((entry) => entry.id === vaultId);

  const askQuote = async (value: bigint, to: string): Promise<WithdrawQuote | null> => {
    setQuote({ status: 'loading' });
    const result = await service.quoteWithdraw(vaultId, value, to);
    if (!result.ok) {
      setQuote({ status: 'error', reason: result.reason });
      return null;
    }
    setQuote({ status: 'ready', quote: result.value });
    return result.value;
  };

  if (snapshot === null || vault === undefined) {
    return (
      <Screen title={vaultFlowCopy.withdraw.title} onBack={onClose}>
        {state.status === 'loading' ? (
          <View testID="withdraw-loading" />
        ) : (
          <EmptyState
            mood="warn"
            title={vaultTabCopy.error}
            body=""
            actionLabel={vaultTabCopy.slow.tryAgain}
            onAction={reload}
          />
        )}
      </Screen>
    );
  }

  return (
    <WithdrawView
      vaultName={vault.name}
      guardianName={vault.status === 'no-guardian' ? null : vault.peerName}
      held={vault.balance}
      symbol={snapshot.network.symbol}
      decimals={snapshot.network.decimals}
      feeBalance={snapshot.gas.balance}
      offline={snapshot.offline}
      quote={quote}
      start={start}
      phase={phase}
      ownAddress={props.ownAddress}
      ownName={props.ownName}
      nowMs={wallet.nowMs}
      chainId={vaultChainId}
      onQuote={(value, to) => {
        void askQuote(value, to);
      }}
      onStart={(value, to) => {
        setStart({ status: 'working' });
        void service.startWithdraw(vaultId, value, to).then((result) => {
          // Turning the signature down is a choice, not a failure: the review is shown as it was.
          if (!result.ok && result.reason === 'rejected') {
            setStart({ status: 'idle' });
            return;
          }
          setStart(
            result.ok
              ? {
                  status: 'done',
                  hours: quote.status === 'ready' ? quote.quote.hours : vault.delayHours,
                  // Without a quote the wait is counted from now, the same length the vault enforces.
                  readyAt:
                    quote.status === 'ready'
                      ? quote.quote.readyAt
                      : Math.floor(wallet.nowMs() / 1000) + vault.delayHours * 3600,
                  value,
                }
              : { status: 'error', reason: result.reason },
          );
        });
      }}
      {...(props.releaseNow === undefined ? {} : { releaseNow: { ...props.releaseNow, vaultId } })}
      onReceive={onReceive}
      onKeepWaiting={() => {
        setAttempt((value) => value + 1);
      }}
      onCheckLater={onClose}
      onDone={onClose}
      onBack={onClose}
    />
  );
}
