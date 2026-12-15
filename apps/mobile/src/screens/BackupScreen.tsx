import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Icon, type IconName } from '../components/Icon';
import { Row } from '../components/Row';
import { SettingsGroup } from '../components/SettingsGroup';
import { StatusCard } from '../components/StatusCard';
import { useAsyncAction } from '../components/useAsyncAction';
import { useSlowOp } from '../components/useSlowOp';
import { Announce } from '../components/Announce';
import { backupCopy } from '../copy/settings';
import { isBackedUp, markFileExported, markPhraseChecked } from '../store/persona';
import { useStore } from '../store/store';
import { guardsAVault } from '../vaultbook/bookStore';
import { theme } from '../theme';
import { shortDate, walletBackupDate } from '../wallet/backupSummary';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

type Operation = 'phrase' | 'file';

export interface BackupScreenProps {
  onBack: () => void;
  onShowGuardianWords: () => void;
  onCheckGuardianWords: () => void;
  onRestoreGuardianWords: () => void;
}

/** Two backups, each with its own words and its own status, so the two sets are never confused. */
export function BackupScreen({
  onBack,
  onShowGuardianWords,
  onCheckGuardianWords,
  onRestoreGuardianWords,
}: BackupScreenProps) {
  const { vault, persona, nowMs, book } = useWallet();
  const status = useStore(persona, (data) => data.backup);
  const guardianWords = useStore(persona, (data) => data.guardianWords);
  const { running, run } = useAsyncAction();
  const [operation, setOperation] = useState<Operation>('phrase');
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const phase = useSlowOp({ running, attempt });
  const guarding = useStore(book.store, (state) => guardsAVault(state.book));
  const backedUp = isBackedUp(status);

  function reveal(): void {
    setOperation('phrase');
    setFailed(false);
    void run(async () => {
      const result = await vault.showRecoveryPhrase();
      if (result === 'checked') {
        persona.set((data) => ({ ...data, backup: markPhraseChecked(data.backup, nowMs()) }));
      }
    });
  }

  function save(): void {
    setOperation('file');
    setFailed(false);
    void run(async () => {
      const sealed = await vault.sealBackup();
      if (sealed.status === 'failed') {
        setFailed(true);
        return;
      }
      if (sealed.status === 'cancelled') return;
      const exported = await vault.exportBackup();
      if (exported === 'failed') {
        setFailed(true);
        return;
      }
      if (exported === 'cancelled') return;
      persona.set((data) => ({ ...data, backup: markFileExported(data.backup, nowMs()) }));
    });
  }

  const explain = phase === 'explain' || phase === 'stuck' || phase === 'timeout';
  const doingWords = operation === 'phrase' ? backupCopy.wallet.opening : backupCopy.wallet.saving;
  const date = walletBackupDate(status);
  const glyph = (name: IconName) => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );
  const rowState = (which: Operation) =>
    running && operation === which && phase !== 'quick'
      ? ('loading' as const)
      : ('default' as const);

  return (
    <Screen title={backupCopy.title} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText color="secondary">{backupCopy.body}</AppText>
        {backedUp ? null : (
          <Banner
            variant="backup"
            title={backupCopy.notBackedUpTitle}
            message={backupCopy.notBackedUpBody}
            actionLabel={backupCopy.backUpNow}
            onAction={reveal}
            testID="backup-banner"
          />
        )}
        {failed ? (
          <Banner variant="warning" title={backupCopy.wallet.saveFailed} message="" />
        ) : null}

        <StatusCard
          icon="wallet"
          title={backupCopy.wallet.title}
          subtitle={backedUp ? backupCopy.wallet.ok(date) : backupCopy.wallet.missing}
          tone={backedUp ? 'ok' : 'warning'}
          testID="backup-wallet-card"
        />
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('key')}
            title={backupCopy.wallet.phraseRow}
            subtitle={backupCopy.wallet.phraseHint}
            state={rowState('phrase')}
            onPress={reveal}
            testID="backup-phrase"
          />
          <Row
            variant="setting"
            surface="card"
            leading={glyph('file')}
            title={backupCopy.wallet.fileRow}
            subtitle={backupCopy.wallet.fileHint}
            value={backupCopy.wallet.fileSave}
            state={rowState('file')}
            onPress={save}
            testID="backup-file"
          />
        </SettingsGroup>
        {running && explain ? (
          <View style={styles.wait}>
            <AppText variant="footnote" color="secondary" accessibilityLiveRegion="polite">
              {phase === 'explain' ? doingWords : backupCopy.stuck}
            </AppText>
            <Announce message={phase === 'explain' ? doingWords : null} />
            {phase === 'stuck' ? (
              <Button
                label={backupCopy.keepWaiting}
                variant="secondary"
                size="sm"
                width="auto"
                onPress={() => {
                  setAttempt((value) => value + 1);
                }}
              />
            ) : null}
          </View>
        ) : null}

        <StatusCard
          icon="shield"
          title={backupCopy.guardian.title}
          subtitle={
            guardianWords.state === 'checked'
              ? backupCopy.guardian.ok(shortDate(guardianWords.atMs))
              : guarding
                ? backupCopy.guardian.missing
                : backupCopy.guardian.beforeGuarding
          }
          tone={guardianWords.state === 'checked' ? 'ok' : guarding ? 'warning' : 'neutral'}
          testID="backup-guardian-card"
        />
        <AppText variant="footnote" color="secondary" style={styles.note}>
          {backupCopy.guardian.body}
        </AppText>
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('eye')}
            title={backupCopy.guardian.show}
            onPress={onShowGuardianWords}
            testID="backup-guardian-show"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('checkCircle')}
            title={backupCopy.guardian.check}
            onPress={onCheckGuardianWords}
            testID="backup-guardian-check"
          />
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('import')}
            title={backupCopy.guardian.restore}
            onPress={onRestoreGuardianWords}
            testID="backup-guardian-restore"
          />
        </SettingsGroup>
        <AppText variant="footnote" color="secondary" style={styles.note}>
          {backupCopy.separate}
        </AppText>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
    gap: theme.space['3'],
  },
  note: { paddingHorizontal: theme.space['1'] },
  wait: { gap: theme.space['2'], alignItems: 'flex-start', paddingHorizontal: theme.space['1'] },
});
