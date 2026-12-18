import { Platform } from 'react-native';

import { EmptyState } from '../../components/EmptyState';
import { RoleChip } from '../../components/RoleChip';
import { displayVaultName } from '../../components/vaultName';
import { vaultTabCopy } from '../../copy/vaults';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { useWallet } from '../../wallet/context';
import { useVaultsSnapshot } from '../context';
import { useNowSeconds } from '../useNowSeconds';
import { OwnedDashboard } from './OwnedDashboard';
import { TopUpHost } from './TopUpHost';
import { useOwnedActions, type OwnedNav } from './useOwnedActions';

/** One owned vault opened from the list, the same dashboard the tab shows for a single vault. */
export function OwnedVaultScreen({
  vaultId,
  nav,
  onBack,
}: {
  vaultId: string;
  nav: OwnedNav;
  onBack: () => void;
}) {
  const wallet = useWallet();
  const { state, reload } = useVaultsSnapshot();
  const now = useNowSeconds(wallet.nowMs);
  const snapshot = state.status === 'ready' ? state.snapshot : null;
  const vault = snapshot?.owned.find((entry) => entry.id === vaultId);
  const actions = useOwnedActions(vault, nav, reload);

  return (
    <Screen
      title={vault === undefined ? '' : displayVaultName(vault.name)}
      onBack={onBack}
      trailing={vault === undefined ? null : <RoleChip role="owner" />}
    >
      <ScreenScroll>
        {snapshot !== null && vault !== undefined ? (
          <>
            <OwnedDashboard
              vault={vault}
              network={snapshot.network}
              gas={snapshot.gas}
              offline={snapshot.offline}
              checkedAt={snapshot.checkedAt}
              now={now}
              ios={Platform.OS === 'ios'}
              busy={actions.busy}
              phase={actions.phase}
              {...actions.handlers}
            />
            {actions.topUp ? (
              <TopUpHost
                target={{ kind: 'vault', vaultId: vault.id }}
                vaultName={vault.name}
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
        ) : (
          <EmptyState
            mood="warn"
            title={vaultTabCopy.error}
            body=""
            actionLabel={vaultTabCopy.slow.tryAgain}
            onAction={reload}
          />
        )}
      </ScreenScroll>
    </Screen>
  );
}
