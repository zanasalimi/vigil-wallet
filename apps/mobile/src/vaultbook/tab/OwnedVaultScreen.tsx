import { useState } from 'react';
import { Platform, View } from 'react-native';

import { openVaultAlert } from '../../alerts/state';
import { useAlerts } from '../../alerts/useAlerts';
import { EmptyState } from '../../components/EmptyState';
import { ProgressLine } from '../../components/ProgressLine';
import { slowOpTimeouts } from '../../components/slowOp';
import { useSlowOp } from '../../components/useSlowOp';
import { RoleChip } from '../../components/RoleChip';
import { VaultRowCard } from '../../components/VaultRowCard';
import { displayVaultName } from '../../components/vaultName';
import { vaultTabCopy } from '../../copy/vaults';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { useSecureScreen } from '../../shell/useSecureScreen';
import { useWallet } from '../../wallet/context';
import { useVaultsSnapshot } from '../context';
import { useNowSeconds } from '../useNowSeconds';
import { OwnedDashboard } from './OwnedDashboard';
import { useOwnedActions, type OwnedNav } from './useOwnedActions';

/** One owned vault opened from the list, the same dashboard the tab shows for a single vault. */
export function OwnedVaultScreen({
  vaultId,
  nav,
  onBack,
  onOpenAlert,
}: {
  vaultId: string;
  nav: OwnedNav;
  onBack: () => void;
  onOpenAlert: (key: string) => void;
}) {
  const wallet = useWallet();
  useSecureScreen(wallet.vault);
  const { state, reload } = useVaultsSnapshot();
  const now = useNowSeconds(wallet.nowMs);
  const snapshot = state.status === 'ready' ? state.snapshot : null;
  const vault = snapshot?.owned.find((entry) => entry.id === vaultId);
  // A failed re-read keeps the name from the last good one, so the bar does not fall back to a generic title.
  const named =
    vault ??
    (state.status === 'error'
      ? state.last?.owned.find((entry) => entry.id === vaultId)
      : undefined);
  const actions = useOwnedActions(vault, nav, reload);
  const { data: alertData } = useAlerts();
  const alert =
    vault === undefined ? undefined : openVaultAlert(alertData, vault.key.chainId, vault.key.safe);
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({
    running: state.status === 'loading',
    timeoutMs: slowOpTimeouts.chainRead,
    attempt,
  });
  const retry = () => {
    setAttempt((current) => current + 1);
    reload();
  };

  return (
    <Screen
      // The bar is named from the first frame; the vault's own name replaces it once it is read.
      title={named === undefined ? vaultTabCopy.title : displayVaultName(named.name)}
      onBack={onBack}
      trailing={named === undefined ? null : <RoleChip role="owner" />}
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
              onOpenAlert={onOpenAlert}
              {...(alert === undefined ? {} : { alert })}
            />
          </>
        ) : state.status === 'loading' && phase !== 'timeout' ? (
          <View testID="owned-loading">
            <VaultRowCard
              name={undefined}
              role="owner"
              status=""
              statusIcon="vault"
              statusWord=""
              state="loading"
            />
            <ProgressLine
              align="start"
              phase={phase}
              words={vaultTabCopy.slow.explain}
              stuckWords={vaultTabCopy.slow.stuck}
              actions={[{ label: vaultTabCopy.slow.tryAgain, onPress: retry }]}
            />
          </View>
        ) : (
          <EmptyState
            mood="warn"
            title={vaultTabCopy.loadErrorOne.title}
            body={vaultTabCopy.loadErrorOne.body}
            actionLabel={vaultTabCopy.slow.tryAgain}
            actionIcon="refresh"
            onAction={retry}
            testID="owned-error"
          />
        )}
      </ScreenScroll>
    </Screen>
  );
}
