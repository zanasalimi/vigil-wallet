import { useState } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { useVaultsService } from '../context';
import { MigrationView, type MigrationBackup, type MigrationStage } from './MigrationView';

export interface MigrationScreenProps {
  /** Opens the wallet words backup; resolves when the person comes back. */
  onBackUpWallet: () => Promise<void>;
  onOpen: () => void;
}

const sixtySeconds = 60_000;

/** The one-time step for a phone that only guarded before: convert, then ask for both backups. */
export function MigrationScreen({ onBackUpWallet, onOpen }: MigrationScreenProps) {
  const wallet = useWallet();
  const service = useVaultsService();
  useSecureScreen(wallet.vault);
  const [stage, setStage] = useState<MigrationStage>({ kind: 'intro' });
  const [attempt, setAttempt] = useState(0);
  // Backed up already, per kind; a backup that was deferred stays missing.
  const [done, setDone] = useState({ wallet: false, guardian: false });
  const phase = useSlowOp({ running: stage.kind === 'working', timeoutMs: sixtySeconds, attempt });

  const next = (after: MigrationBackup | null, flags: { wallet: boolean; guardian: boolean }) => {
    if (after === null && !flags.wallet) setStage({ kind: 'backup', which: 'wallet' });
    else if (after !== 'guardian' && !flags.guardian)
      setStage({ kind: 'backup', which: 'guardian' });
    else setStage({ kind: 'done', missing: { wallet: !flags.wallet, guardian: !flags.guardian } });
  };

  const run = () => {
    setStage({ kind: 'working' });
    void service.runMigration().then(async (result) => {
      if (!result.ok) {
        setStage(result.reason === 'offline' ? { kind: 'offline' } : { kind: 'error' });
        return;
      }
      const needed = await service.migrationBackups();
      const flags = { wallet: !needed.wallet, guardian: !needed.guardian };
      setDone(flags);
      next(null, flags);
    });
  };

  return (
    <MigrationView
      stage={phase === 'timeout' ? { kind: 'error' } : stage}
      phase={phase}
      onContinue={run}
      onBackUp={(which) => {
        const finish = (ok: boolean) => {
          const flags = { ...done, [which]: ok || done[which] };
          setDone(flags);
          next(which, flags);
        };
        if (which === 'wallet') {
          void onBackUpWallet().then(() => {
            finish(true);
          });
        } else
          void service.guardianWords().then((result) => {
            finish(result === 'checked' || result === 'done');
          });
      }}
      onDefer={(which) => {
        next(which, done);
      }}
      onKeepWaiting={() => {
        setAttempt((value) => value + 1);
      }}
      onRetry={run}
      onOpen={onOpen}
    />
  );
}
