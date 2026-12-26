import { useRef, useState } from 'react';
import { Platform } from 'react-native';

import { openVaultAlert } from '../../alerts/state';
import { alertsController, useAlerts } from '../../alerts/useAlerts';
import { useSlowOp } from '../../components/useSlowOp';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { useVaultsService, useVaultsSnapshot } from '../context';
import type { StopRequest, StopStep } from '../service';
import type { FailReason } from '../types';
import { useNowSeconds } from '../useNowSeconds';
import { GuardingDetailView, type StopProgress, type VaultCodeState } from './GuardingDetailView';
import { useWallets } from '../../wallet/useWallets';
import { WalletChoiceGate } from '../../wallet/WalletChoiceGate';
import type { WalletId } from '../../signing/signer';
import { TopUpHost } from './TopUpHost';

export interface GuardingDetailNav {
  back: () => void;
  alert: (key: string) => void;
  receive: () => void;
  release: () => void;
  wallet: (id: WalletId) => void;
}

/** One guarded vault. Stopping uses this wallet's own balance for the fee, topping up first if short. */
export function GuardingDetailScreen({
  vaultId,
  nav,
}: {
  vaultId: string;
  nav: GuardingDetailNav;
}) {
  const service = useVaultsService();
  const { state: walletsState } = useWallets();
  const wallets = walletsState.status === 'ready' ? walletsState.wallets : [];
  const wallet = useWallet();
  useSecureScreen(wallet.vault);
  const { state, reload } = useVaultsSnapshot();
  const now = useNowSeconds(wallet.nowMs);
  const [step, setStep] = useState<StopStep>('signing');
  const [stopping, setStopping] = useState<'idle' | 'running' | 'failed'>('idle');
  const [stopReason, setStopReason] = useState<FailReason | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [topUp, setTopUp] = useState(false);
  const [leaveFailed, setLeaveFailed] = useState(false);
  const [code, setCode] = useState<VaultCodeState>({ kind: 'hidden' });
  const last = useRef<StopRequest['target'] | null>(null);
  const phase = useSlowOp({ running: stopping === 'running', attempt });

  const snapshot = state.status === 'ready' ? state.snapshot : null;
  const vault = snapshot?.guarded.find((entry) => entry.id === vaultId);
  const { data: alertData } = useAlerts();
  const alert =
    vault === undefined ? undefined : openVaultAlert(alertData, vault.key.chainId, vault.key.safe);

  const stop = (target: StopRequest['target']) => {
    last.current = target;
    setStopping('running');
    void service.stop({ vaultId, target }, setStep).then((result) => {
      setStopping(result.ok ? 'idle' : 'failed');
      setStopReason(result.ok ? null : result.reason);
      reload();
      if (result.ok && vault !== undefined) {
        void alertsController(wallet).stoppedHere(vault.key.chainId, vault.key.safe);
      }
    });
  };

  const progress: StopProgress =
    stopping === 'running'
      ? { kind: 'running', step, phase }
      : stopping === 'failed'
        ? { kind: 'failed', ...(stopReason === null ? {} : { reason: stopReason }) }
        : { kind: 'idle' };

  const stage =
    snapshot === null
      ? state.status === 'error'
        ? ({ kind: 'error' } as const)
        : ({ kind: 'loading' } as const)
      : vault === undefined
        ? ({ kind: 'error' } as const)
        : ({ kind: 'ready', vault } as const);

  return (
    <>
      <GuardingDetailView
        stage={stage}
        network={snapshot?.network ?? { name: '', test: true, symbol: '', decimals: 18 }}
        gas={snapshot?.gas ?? { balance: null, perStop: 0n }}
        offline={snapshot?.offline ?? false}
        checkedAt={snapshot?.checkedAt ?? null}
        now={now}
        ios={Platform.OS === 'ios'}
        stop={progress}
        onStop={stop}
        code={code}
        onShowCode={() => {
          setCode({ kind: 'loading' });
          void service.handoverCode(vaultId).then((result) => {
            setCode(result.ok ? { kind: 'ready', parts: result.value.parts } : { kind: 'failed' });
          });
        }}
        onShare={(text) => {
          void wallet.platform.shareText(text);
        }}
        onRelease={nav.release}
        onOpenAlert={nav.alert}
        {...(alert === undefined ? {} : { alert })}
        onTopUp={() => {
          setTopUp(true);
        }}
        leaveFailed={leaveFailed}
        onStopGuarding={() => {
          setLeaveFailed(false);
          void service.stopGuarding(vaultId).then((result) => {
            if (result.ok) nav.back();
            else {
              setLeaveFailed(true);
              reload();
            }
          });
        }}
        onRemove={() => {
          setLeaveFailed(false);
          void service.removeReplaced(vaultId).then((result) => {
            if (result.ok) nav.back();
            else {
              setLeaveFailed(true);
              reload();
            }
          });
        }}
        onKeepWaiting={() => {
          setAttempt((current) => current + 1);
        }}
        onRetry={() => {
          if (stage.kind === 'ready' && last.current !== null) stop(last.current);
          else reload();
        }}
        onBack={nav.back}
      />
      {topUp && snapshot !== null ? (
        <WalletChoiceGate
          variant="payer"
          onCancel={() => {
            setTopUp(false);
          }}
          onOpenWallet={(id) => {
            setTopUp(false);
            nav.wallet(id);
          }}
        >
          {(payer) => (
            <TopUpHost
              payerName={wallets.find((entry) => entry.id === payer)?.name ?? null}
              target={{ kind: 'guardian', vaultId, ...(payer === null ? {} : { payer }) }}
              symbol={snapshot.network.symbol}
              decimals={snapshot.network.decimals}
              onClose={() => {
                setTopUp(false);
                reload();
              }}
              onReceive={() => {
                setTopUp(false);
                nav.receive();
              }}
            />
          )}
        </WalletChoiceGate>
      ) : null}
    </>
  );
}
