import { useState } from 'react';
import { Platform } from 'react-native';

import { slowOpTimeouts } from '../../components/slowOp';
import { useSlowOp } from '../../components/useSlowOp';
import { theme } from '../../theme';
import { useWallet } from '../../wallet/context';
import { useVaultsService, useVaultsSnapshot } from '../context';
import { useNowSeconds } from '../useNowSeconds';
import { TopUpHost } from './TopUpHost';
import { useOwnedActions, type OwnedNav } from './useOwnedActions';
import { VaultTabView } from './VaultTabView';

export interface VaultTabNav extends OwnedNav {
  create: () => void;
  openOwned: (id: string) => void;
  openGuarded: (id: string) => void;
  join: () => void;
  guardAgain: () => void;
  openNetworks: () => void;
}

/** The Vault tab: reads the lists through the service and remembers the chosen segment. */
export function VaultTabScreen({ nav }: { nav: VaultTabNav }) {
  const service = useVaultsService();
  const wallet = useWallet();
  const { state, reload } = useVaultsSnapshot();
  const now = useNowSeconds(wallet.nowMs);
  const [segment, setSegment] = useState(() => service.selectedSegment());
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({
    running: state.status === 'loading',
    timeoutMs: slowOpTimeouts.chainRead,
    attempt,
  });
  const snapshot = state.status === 'ready' ? state.snapshot : null;
  const only = snapshot?.owned.length === 1 ? snapshot.owned[0] : undefined;
  const actions = useOwnedActions(only, nav, reload);

  const stage =
    state.status === 'ready'
      ? ({ kind: 'ready', snapshot: state.snapshot } as const)
      : state.status === 'error' || phase === 'timeout'
        ? ({ kind: 'error' } as const)
        : ({ kind: 'loading' } as const);

  return (
    <>
      <VaultTabView
        stage={stage}
        phase={phase}
        segment={segment}
        ios={Platform.OS === 'ios'}
        now={now}
        busy={actions.busy}
        actionPhase={actions.phase}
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
        onOpenGuarded={nav.openGuarded}
        onJoin={nav.join}
        onGuardAgain={nav.guardAgain}
        onOpenNetworks={nav.openNetworks}
        dashboard={actions.handlers}
      />
      {actions.topUp && only !== undefined && snapshot !== null ? (
        <TopUpHost
          target={{ kind: 'vault', vaultId: only.id }}
          vaultName={only.name}
          symbol={snapshot.network.symbol}
          decimals={snapshot.network.decimals}
          onClose={actions.closeTopUp}
          onReceive={() => {
            actions.closeTopUp();
            nav.receive();
          }}
        />
      ) : null}
    </>
  );
}
