import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { EmptyState } from '../../components/EmptyState';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { vaultTabCopy } from '../../copy/vaults';
import { Screen } from '../../screens/Screen';

import { useSlowOp } from '../../components/useSlowOp';
import type { CameraPermission } from '../../pairing/camera';
import { useWallet } from '../../wallet/context';
import { vaultChainId } from '../network';
import { useVaultsService, useVaultsSnapshot } from '../context';
import type { WithdrawQuote } from '../service';
import { EarlyReleaseStep } from './EarlyReleaseStep';
import { WithdrawView, type QuoteStatus, type StartStatus } from './WithdrawView';

export interface WithdrawScreenProps {
  vaultId: string;
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  readText: () => Promise<string>;
  onShare: (text: string) => void;
  ownAddress: string;
  ownName: string;
  onReceive: () => void;
  onClose: () => void;
}

/** Quotes and starts a withdrawal through the service; a started one is never retried on its own. */
export function WithdrawScreen(props: WithdrawScreenProps) {
  const { vaultId, onReceive, onClose } = props;
  const wallet = useWallet();
  const service = useVaultsService();
  const { state, reload } = useVaultsSnapshot();
  const [quote, setQuote] = useState<QuoteStatus>({ status: 'idle' });
  const [start, setStart] = useState<StartStatus>({ status: 'idle' });
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: start.status === 'working', attempt });
  const snapshot = state.status === 'ready' ? state.snapshot : null;
  const vault = snapshot?.owned.find((entry) => entry.id === vaultId);

  const askQuote = async (
    value: bigint,
    to: string,
    early: boolean,
  ): Promise<WithdrawQuote | null> => {
    setQuote({ status: 'loading' });
    const result = await service.quoteWithdraw(vaultId, value, to, early);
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
      renderEarly={(value, to) => (
        <EarlyReleaseStep
          vaultId={vaultId}
          value={value}
          to={to}
          permission={props.permission}
          onRequestPermission={props.onRequestPermission}
          renderCamera={props.renderCamera}
          readText={props.readText}
          onShare={props.onShare}
          nowMs={wallet.nowMs}
          onReleased={() => {
            setStart({ status: 'released' });
          }}
        />
      )}
      onQuote={(value, to, early) => {
        void askQuote(value, to, early);
      }}
      onStart={(value, to) => {
        setStart({ status: 'working' });
        void service.startWithdraw(vaultId, value, to).then((result) => {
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
