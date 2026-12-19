import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { HeroCard } from '../components/HeroCard';
import { Icon, type IconName } from '../components/Icon';
import { useAsyncAction } from '../components/useAsyncAction';
import { useSlowOp } from '../components/useSlowOp';
import { eraseCopy } from '../copy/backup';
import { useCachedTotal } from '../home/useCachedTotal';
import { isBackedUp } from '../store/persona';
import { useStore } from '../store/store';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { guardianOwnerNames, joinNames } from '../vaultbook/names';
import { fullDate } from '../wallet/backupSummary';
import { useAccounts, useWallet } from '../wallet/context';
import { Screen } from './Screen';

export interface ResetScreenProps {
  onBack: () => void;
  onBackUp: () => void;
}

/** What erasing removes, in the design's order. A line shows only when it is true for this phone. */
function consequences(
  owners: readonly string[],
  hasVault: boolean,
): { icon: IconName; text: string }[] {
  const rows: { icon: IconName; text: string }[] = [
    { icon: 'delete', text: eraseCopy.rows.keys },
    { icon: 'wallet', text: eraseCopy.rows.money },
  ];
  if (owners.length > 0) {
    rows.push({
      icon: 'guardian',
      text: eraseCopy.rows.guardian(joinNames(owners.map((owner) => `${owner}'s`))),
    });
  }
  if (hasVault) rows.push({ icon: 'vault', text: eraseCopy.rows.vault });
  return rows;
}

/** Erases Vigil from this phone. The native password check runs inside the erase, before anything goes. */
export function ResetScreen({ onBack, onBackUp }: ResetScreenProps) {
  const { persona, lifecycle, vault, book } = useWallet();
  useSecureScreen(vault);
  const backup = useStore(persona, (data) => data.backup);
  const pairings = useStore(book.store, (state) => state.book);
  const accounts = useAccounts();
  const total = useCachedTotal();
  const backedUp = isBackedUp(backup);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { running, run } = useAsyncAction();
  const phase = useSlowOp({ running, attempt });
  const name = accounts.status === 'ready' ? accounts.active.name : 'Main';
  const owners = guardianOwnerNames(pairings);
  const file = backup.file === null ? null : fullDate(backup.file.atMs);
  const words = backup.phrase.state !== 'none';
  const ownsVault = useStore(persona, (data) => data.vaults.length > 0);

  function erase(): void {
    setFailed(false);
    void run(async () => {
      try {
        await lifecycle.reset();
      } catch {
        setFailed(true);
      } finally {
        setAsking(false);
      }
    });
  }

  const dialog = backedUp ? eraseCopy.dialog.backed : eraseCopy.dialog.none;
  return (
    <Screen title={eraseCopy.title} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="sub" color="secondary" style={styles.intro}>
          {eraseCopy.intro(name)}
        </AppText>
        <View style={styles.rows}>
          {consequences(owners, ownsVault).map((row) => (
            <View key={row.text} style={styles.row}>
              <Icon
                name={row.icon}
                size={theme.size['icon-field']}
                color={theme.color.text.primary}
                testID="reset-row-icon"
              />
              <AppText variant="callout" color="secondary" style={styles.rowText}>
                {row.text}
              </AppText>
            </View>
          ))}
        </View>
        <View style={styles.status}>
          <HeroCard
            lead={
              backedUp
                ? { kind: 'chip', icon: 'check', tone: 'safe' }
                : { kind: 'chip', icon: 'alert', tone: 'danger' }
            }
            title={backedUp ? eraseCopy.status.ok : eraseCopy.status.none}
            subtitle={
              backedUp ? eraseCopy.status.okLine(words, file) : eraseCopy.status.noneLine(total)
            }
            testID="reset-status"
          />
        </View>
        <View style={styles.actions}>
          {backedUp ? (
            <Button
              label={eraseCopy.erase}
              variant="destructive"
              testID="reset-erase"
              onPress={() => {
                setAsking(true);
              }}
            />
          ) : (
            <>
              <Button
                label={eraseCopy.backUpFirst}
                onPress={onBackUp}
                testID="reset-backup-first"
              />
              <Button
                label={eraseCopy.eraseAnyway}
                variant="destructive-soft"
                testID="reset-erase"
                onPress={() => {
                  setAsking(true);
                }}
              />
            </>
          )}
        </View>
        {running && (phase === 'explain' || phase === 'stuck' || phase === 'timeout') ? (
          <View style={styles.wait} accessibilityLiveRegion="polite">
            <AppText variant="footnote" color="secondary">
              {phase === 'explain' ? eraseCopy.erasing : eraseCopy.stuck}
            </AppText>
            <Announce message={phase === 'explain' ? eraseCopy.erasing : null} />
            {phase === 'explain' ? null : (
              <Button
                label={eraseCopy.keepWaiting}
                variant="secondary"
                size="sm"
                width="auto"
                onPress={() => {
                  setAttempt((value) => value + 1);
                }}
              />
            )}
          </View>
        ) : null}
        {failed ? (
          <AppText variant="subhead" accessibilityRole="alert" style={styles.error}>
            {eraseCopy.failed}
          </AppText>
        ) : null}
      </ScrollView>
      <Dialog
        visible={asking}
        variant="destructive"
        title={backedUp ? eraseCopy.dialog.backed.title(name) : eraseCopy.dialog.none.title}
        body={backedUp ? eraseCopy.dialog.backed.body : eraseCopy.dialog.none.body(total)}
        confirm={{ label: dialog.confirm, onPress: erase }}
        cancel={{
          label: dialog.cancel,
          onPress: () => {
            setAsking(false);
            // With no backup the safe choice is the way to make one.
            if (!backedUp) onBackUp();
          },
        }}
        confirmState={running ? 'loading' : 'default'}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
  },
  intro: { marginHorizontal: theme.space['1'], marginTop: theme.space['0.5'] },
  rows: { marginTop: theme.space['2.5'] },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['touch-min-ios'],
    paddingVertical: theme.space['1.5'],
  },
  rowText: { flex: 1 },
  status: { marginTop: theme.space['4'] },
  actions: { gap: theme.space['2'], marginTop: theme.space['4.5'] },
  wait: { alignItems: 'flex-start', gap: theme.space['2'], marginTop: theme.space['3'] },
  error: { color: theme.color.status.danger, marginTop: theme.space['3'] },
});
