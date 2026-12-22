import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Identicon } from '../../components/Identicon';
import { RoleChip } from '../../components/RoleChip';
import { displayVaultName } from '../../components/vaultName';
import { vaultTabCopy } from '../../copy/vaults';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import { useVaultsSnapshot } from '../context';

const text = vaultTabCopy.guardian;

const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

/**
 * Who guards this vault, and what changing them involves, before anything starts: the change
 * itself waits for the vault's delay, so the owner reads that first.
 */
export function GuardianScreen({
  vaultId,
  onChoose,
  onBack,
}: {
  vaultId: string;
  onChoose: () => void;
  onBack: () => void;
}) {
  const { state, reload } = useVaultsSnapshot();
  const snapshot =
    state.status === 'ready' ? state.snapshot : state.status === 'error' ? state.last : null;
  const vault = snapshot?.owned.find((entry) => entry.id === vaultId);

  if (vault === undefined) {
    return (
      <Screen title={text.title} onBack={onBack}>
        {state.status === 'loading' ? (
          <View testID="guardian-loading" />
        ) : (
          <EmptyState
            mood="warn"
            title={vaultTabCopy.loadErrorOne.title}
            body={vaultTabCopy.loadErrorOne.body}
            actionLabel={vaultTabCopy.slow.tryAgain}
            actionIcon="refresh"
            onAction={reload}
          />
        )}
      </Screen>
    );
  }

  const name = displayVaultName(vault.peerName);
  return (
    <Screen title={text.title} onBack={onBack}>
      <ScreenScroll>
        <View style={styles.card} testID="guardian-card">
          <Identicon address={vault.peerAddress} />
          <View style={styles.main}>
            <AppText variant="headline">{name}</AppText>
            <AppText variant="callout" color="secondary">
              {short(vault.peerAddress)}
            </AppText>
          </View>
          <RoleChip role="guardian" />
        </View>
        <AppText variant="body" color="secondary" style={styles.explain}>
          {text.explain(name, vault.delayHours)}
        </AppText>
        <Button label={text.choose} width="full" onPress={onChoose} testID="guardian-choose" />
      </ScreenScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    flexDirection: 'row',
    gap: theme.space['3'],
    marginTop: theme.space['2'],
    padding: theme.space['4'],
  },
  main: { flex: 1, gap: theme.space['0.5'] },
  explain: { marginBottom: theme.space['4'], marginTop: theme.space['3.5'] },
});
