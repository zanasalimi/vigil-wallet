import { useMemo, useState } from 'react';
import { Platform } from 'react-native';

import { useAlerts } from '../../alerts/useAlerts';
import { vaultsWithOpenAlerts } from '../../alerts/state';
import { slowOpTimeouts } from '../../components/slowOp';
import { useSlowOp } from '../../components/useSlowOp';
import { theme } from '../../theme';
import { useWallet } from '../../wallet/context';
import { useVaultsService, useVaultsSnapshot } from '../context';
import { useNowSeconds } from '../useNowSeconds';
import type { OwnedNav } from './useOwnedActions';
import { VaultTabView } from './VaultTabView';

export interface VaultTabNav extends OwnedNav {
  create: () => void;
  receive: () => void;
  openOwned: (id: string) => void;
  openGuarded: (id: string) => void;
  join: () => void;
  guardAgain: () => void;
  addExisting: () => void;
  openNetworks: () => void;
}

/** The Vault tab: reads the lists through the service and remembers the chosen segment. */
export function VaultTabScreen({ nav }: { nav: VaultTabNav }) {
  const service = useVaultsService();
  const wallet = useWallet();
  const { state, reload } = useVaultsSnapshot();
  const now = useNowSeconds(wallet.nowMs);
  const { data: alertData } = useAlerts();
  const alerted = useMemo(() => vaultsWithOpenAlerts(alertData), [alertData]);
  const [segment, setSegment] = useState(() => service.selectedSegment());
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({
    running: state.status === 'loading',
    timeoutMs: slowOpTimeouts.chainRead,
    attempt,
  });

  // The hard error is for a read that failed. One that is only slow keeps its place and says so:
  // the budget running out is no answer from the chain, and the list replaces the words on arrival.
  const stage =
    state.status === 'ready'
      ? ({ kind: 'ready', snapshot: state.snapshot } as const)
      : state.status === 'error'
        ? ({ kind: 'error' } as const)
        : ({ kind: 'loading' } as const);

  return (
    <>
      <VaultTabView
        stage={stage}
        phase={phase === 'timeout' ? 'stuck' : phase}
        segment={segment}
        ios={Platform.OS === 'ios'}
        now={now}
        alertedVaults={alerted}
        tabBarHeight={theme.size['tab-bar']}
        onSegment={(next) => {
          setSegment(next);
          service.selectSegment(next);
        }}
        onRetry={() => {
          setAttempt((current) => current + 1);
          reload();
        }}
        onCreate={nav.create}
        onOpenOwned={nav.openOwned}
        onAddGuardian={nav.addGuardian}
        onOpenGuarded={nav.openGuarded}
        onJoin={nav.join}
        onGuardAgain={nav.guardAgain}
        onAddExisting={nav.addExisting}
        onOpenNetworks={nav.openNetworks}
      />
    </>
  );
}
