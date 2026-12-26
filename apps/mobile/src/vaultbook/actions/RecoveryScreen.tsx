import { useCallback, useEffect, useState } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import { slowOpTimeouts } from '../../components/slowOp';
import { useSecureScreen } from '../../shell/useSecureScreen';
import type { WalletId } from '../../../modules/signer';
import { useWallet } from '../../wallet/context';
import { ChooseWalletSheet } from '../../wallet/ChooseWalletSheet';
import { useWalletAmounts } from '../../wallet/useWalletAmounts';
import { useWallets } from '../../wallet/useWallets';
import { useVaultsService } from '../context';
import type { RecoveryCandidate } from '../service';
import { RecoveryView, type RecoveryStage } from './RecoveryView';

export interface RecoveryScreenProps {
  onFinish: () => void;
  /** Opens the detail of a wallet picked to make room. */
  onOpenWallet: (id: WalletId) => void;
}

/** After a restore: what the network knows about this wallet's vaults, confirmed one by one. */
export function RecoveryScreen({ onFinish, onOpenWallet }: RecoveryScreenProps) {
  const wallet = useWallet();
  const service = useVaultsService();
  useSecureScreen(wallet.vault);
  const [found, setFound] = useState<readonly RecoveryCandidate[] | null>(null);
  const [problem, setProblem] = useState<'error' | 'offline' | null>(null);
  const [verifying, setVerifying] = useState<string | null>(null);
  const [verified, setVerified] = useState<readonly string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [full, setFull] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const { state: listed } = useWallets();
  const amountOf = useWalletAmounts();
  const phase = useSlowOp({
    running: found === null && problem === null,
    timeoutMs: slowOpTimeouts.chainRead,
    attempt,
  });

  const look = useCallback(() => {
    setProblem(null);
    setFound(null);
    void service.discoverVaults().then((result) => {
      if (result.ok) setFound(result.value);
      else setProblem(result.reason === 'offline' ? 'offline' : 'error');
    });
  }, [service]);
  useEffect(look, [look]);

  const stage: RecoveryStage =
    problem !== null
      ? { kind: problem }
      : found === null
        ? phase === 'timeout'
          ? { kind: 'error' }
          : { kind: 'looking' }
        : {
            kind: 'list',
            candidates: found,
            verifying,
            verified,
            ...(full === null || listed.status !== 'ready'
              ? {}
              : { full: { id: full, max: listed.limit } }),
          };

  return (
    <>
      <RecoveryView
        stage={stage}
        phase={phase}
        onVerify={(id) => {
          setVerifying(id);
          setFull(null);
          void service.verifyCandidate(id).then((result) => {
            setVerifying(null);
            if (result.ok) setVerified((list) => [...list, id]);
            else if (result.reason === 'wallets-full') setFull(id);
          });
        }}
        onNotMine={(id) => {
          service.dismissCandidate(id);
          setFound((list) => list?.filter((entry) => entry.id !== id) ?? list);
        }}
        onChooseRemove={() => {
          setChoosing(true);
        }}
        onDone={onFinish}
        onLater={onFinish}
        onRetry={look}
        onKeepWaiting={() => {
          setAttempt((value) => value + 1);
        }}
        onSkip={onFinish}
      />
      {listed.status === 'ready' && listed.wallets[0] !== undefined ? (
        <ChooseWalletSheet
          visible={choosing}
          variant="remove"
          wallets={listed.wallets}
          lastSigning={listed.wallets[0].id}
          limit={listed.limit}
          keysExhausted={listed.keysExhausted}
          amountOf={amountOf}
          onPick={(wallet) => {
            setChoosing(false);
            onOpenWallet(wallet.id);
          }}
          onClose={() => {
            setChoosing(false);
          }}
          onAddWallet={() => {
            setChoosing(false);
          }}
          onChooseRemove={() => {
            setChoosing(false);
          }}
        />
      ) : null}
    </>
  );
}
