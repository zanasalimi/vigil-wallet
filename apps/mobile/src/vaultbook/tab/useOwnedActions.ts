import { useState } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import { useVaultsService } from '../context';
import type { OwnedDashboardProps } from './OwnedDashboard';

export interface OwnedNav {
  withdraw: (id: string) => void;
  /** Shows the vault's address, by its Safe address, so money can be sent to it. */
  deposit: (safe: string) => void;
  replace: (id: string) => void;
  handover: (id: string) => void;
  addGuardian: (id: string, hours: number) => void;
  move: (id: string) => void;
}

/** What the owner's dashboard buttons do, shared by the tab and the vault's own screen. */
export function useOwnedActions(
  vault: { id: string; delayHours: number; key: { safe: string } } | undefined,
  nav: OwnedNav,
  reload: () => void,
): {
  handlers: Pick<
    OwnedDashboardProps,
    | 'onWithdraw'
    | 'onDeposit'
    | 'onReplace'
    | 'onMove'
    | 'onHandover'
    | 'onAddGuardian'
    | 'onRelease'
    | 'onKeepWaiting'
    | 'onCheckLater'
  >;
  busy: boolean;
  phase: OwnedDashboardProps['phase'];
} {
  const service = useVaultsService();
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: busy, attempt });
  const id = vault?.id ?? '';
  return {
    busy,
    phase,
    handlers: {
      onWithdraw: () => {
        nav.withdraw(id);
      },
      onDeposit: () => {
        if (vault !== undefined) nav.deposit(vault.key.safe);
      },
      onReplace: () => {
        nav.replace(id);
      },
      onMove: () => {
        nav.move(id);
      },
      onHandover: () => {
        nav.handover(id);
      },
      onAddGuardian: () => {
        nav.addGuardian(id, vault?.delayHours ?? 48);
      },
      onRelease: (nonce) => {
        setBusy(true);
        void service.executeQueued(id, nonce).then(() => {
          setBusy(false);
          reload();
        });
      },
      onKeepWaiting: () => {
        setAttempt((current) => current + 1);
      },
      onCheckLater: () => {
        setBusy(false);
        reload();
      },
    },
  };
}
