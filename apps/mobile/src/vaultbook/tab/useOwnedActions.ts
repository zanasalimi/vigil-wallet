import { useState } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import { useVaultsService } from '../context';
import type { OwnedDashboardProps } from './OwnedDashboard';

export interface OwnedNav {
  withdraw: (id: string) => void;
  replace: (id: string) => void;
  handover: (id: string) => void;
  addGuardian: (id: string, hours: number) => void;
  receive: () => void;
}

/** What the owner's dashboard buttons do, shared by the tab and the vault's own screen. */
export function useOwnedActions(
  vault: { id: string; delayHours: number } | undefined,
  nav: OwnedNav,
  reload: () => void,
): {
  handlers: Pick<
    OwnedDashboardProps,
    | 'onWithdraw'
    | 'onTopUp'
    | 'onReplace'
    | 'onHandover'
    | 'onAddGuardian'
    | 'onRelease'
    | 'onKeepWaiting'
    | 'onCheckLater'
  >;
  busy: boolean;
  phase: OwnedDashboardProps['phase'];
  topUp: boolean;
  closeTopUp: () => void;
} {
  const service = useVaultsService();
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [topUp, setTopUp] = useState(false);
  const phase = useSlowOp({ running: busy, attempt });
  const id = vault?.id ?? '';
  return {
    busy,
    phase,
    topUp,
    closeTopUp: () => {
      setTopUp(false);
      reload();
    },
    handlers: {
      onWithdraw: () => {
        nav.withdraw(id);
      },
      onTopUp: () => {
        setTopUp(true);
      },
      onReplace: () => {
        nav.replace(id);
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
