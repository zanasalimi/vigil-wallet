import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Checkbox } from '../components/Checkbox';
import { HoldButton } from '../components/HoldButton';
import { Icon } from '../components/Icon';
import { StatusCard } from '../components/StatusCard';
import { useAsyncAction } from '../components/useAsyncAction';
import { useSlowOp } from '../components/useSlowOp';
import { backupCopy, eraseCopy } from '../copy/settings';
import { isBackedUp } from '../store/persona';
import { useStore } from '../store/store';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { walletBackupDate } from '../wallet/backupSummary';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

export interface ResetScreenProps {
  onBack: () => void;
  onBackUp: () => void;
}

/** Erases Vigil from this phone. The native password check runs inside the erase, before anything goes. */
export function ResetScreen({ onBack, onBackUp }: ResetScreenProps) {
  const { persona, lifecycle, vault } = useWallet();
  useSecureScreen(vault);
  const backup = useStore(persona, (data) => data.backup);
  const backedUp = isBackedUp(backup);
  const [agreed, setAgreed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { running, run } = useAsyncAction();
  const phase = useSlowOp({ running, attempt });
  const blocked = !backedUp && !agreed;

  function erase(): void {
    setFailed(false);
    void run(async () => {
      try {
        await lifecycle.reset();
      } catch {
        setFailed(true);
      }
    });
  }

  return (
    <Screen title={eraseCopy.title} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText color="secondary">{eraseCopy.body}</AppText>
        <View style={styles.rows}>
          {eraseCopy.rows.map((row) => (
            <View key={row.text} style={styles.row}>
              <Icon name={row.icon} size={theme.size['icon-md']} color={theme.color.text.primary} />
              <AppText color="secondary" style={styles.rowText}>
                {row.text}
              </AppText>
            </View>
          ))}
        </View>
        <StatusCard
          icon={backedUp ? 'check' : 'alert'}
          tone={backedUp ? 'ok' : 'warning'}
          title={backedUp ? eraseCopy.backedUp : eraseCopy.notBackedUp}
          subtitle={
            backedUp ? backupCopy.wallet.ok(walletBackupDate(backup)) : eraseCopy.notBackedUpBody
          }
        />
        {backedUp ? null : (
          <>
            <Button label={eraseCopy.backUpFirst} onPress={onBackUp} testID="reset-backup-first" />
            <Checkbox label={eraseCopy.understand} checked={agreed} onChange={setAgreed} />
          </>
        )}
        <HoldButton
          variant="destructive"
          label={eraseCopy.hold}
          verb={eraseCopy.verb}
          confirmedLabel={eraseCopy.erasing}
          state={blocked ? 'disabled' : running ? 'loading' : failed ? 'error' : 'default'}
          testID="reset-hold"
          onConfirm={erase}
        />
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
    gap: theme.space['4'],
  },
  rows: { gap: theme.space['1'] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['3'],
    paddingVertical: theme.space['2'],
  },
  rowText: { flex: 1 },
  wait: { gap: theme.space['2'], alignItems: 'flex-start' },
  error: { color: theme.color.status.danger },
});
