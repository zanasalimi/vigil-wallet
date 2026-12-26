import { useCallback, useEffect, useState } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { useVaultsService, useVaultsSnapshot } from '../context';
import type { DelayHours, Prerequisites, SetupStep } from '../service';
import type { WalletId } from '../../signing/signer';
import { VaultSetupView, type VaultSetupStage } from './VaultSetupView';

export interface VaultSetupNav {
  /** The vault exists; the next step is pairing its guardian. */
  created: (hours: DelayHours, name: string) => void;
  backUp: () => void;
  /** Opens Receive on the wallet the fee has to reach, or the picked one when none is known. */
  receive: (wallet: WalletId | null) => void;
  close: () => void;
}

/** Creates the vault in two named steps. Once sent it is never cancelled or sent again on its own. */
export function VaultSetupScreen({ nav }: { nav: VaultSetupNav }) {
  const service = useVaultsService();
  useSecureScreen(useWallet().vault);
  const { state } = useVaultsSnapshot();
  const [prerequisites, setPrerequisites] = useState<Prerequisites | null>(null);
  const [stage, setStage] = useState<VaultSetupStage>({ kind: 'form' });
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: stage.kind === 'working', attempt });
  const snapshot = state.status === 'ready' ? state.snapshot : null;

  const readPrerequisites = useCallback(() => {
    setPrerequisites(null);
    void service.prerequisites().then(setPrerequisites);
  }, [service]);
  useEffect(() => {
    readPrerequisites();
  }, [readPrerequisites]);

  const run = (
    start: (onStep: (step: SetupStep) => void) => ReturnType<typeof service.createVault>,
    after: () => void,
  ) => {
    setStage({ kind: 'working', step: 'creating' });
    void start((step) => {
      setStage({ kind: 'working', step });
    }).then((result) => {
      if (result.ok) after();
      else if (result.reason === 'mismatch') setStage({ kind: 'mismatch' });
      else setStage({ kind: 'failed', reason: result.reason });
    });
  };

  return (
    <VaultSetupView
      stage={stage}
      prerequisites={prerequisites}
      symbol={snapshot?.network.symbol ?? 'ETH'}
      decimals={snapshot?.network.decimals ?? 18}
      offline={snapshot?.offline ?? false}
      phase={phase}
      onCreate={(input) => {
        run(
          (onStep) => service.createVault(input, onStep),
          () => {
            nav.created(input.hours, input.name);
          },
        );
      }}
      onBackUp={nav.backUp}
      onReceive={() => {
        nav.receive(prerequisites?.owner ?? null);
      }}
      onRetry={() => {
        setStage({ kind: 'form' });
        // The failure may have changed what is still missing.
        readPrerequisites();
      }}
      onRecheck={readPrerequisites}
      onContinue={() => {
        run(
          (onStep) => service.continueSetup(onStep),
          () => {
            nav.close();
          },
        );
      }}
      onKeepWaiting={() => {
        setAttempt((current) => current + 1);
      }}
      onClose={nav.close}
    />
  );
}
