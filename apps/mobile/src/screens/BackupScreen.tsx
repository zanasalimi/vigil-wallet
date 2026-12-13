import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Row } from '../components/Row';
import { copy } from '../copy/copy';
import { markFileExported, type BackupStatus } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { useShowRecoveryPhrase } from '../wallet/useShowRecoveryPhrase';
import { Screen } from './Screen';

type Progress = 'idle' | 'working' | 'failed';

const shortDate = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export function phraseLine(status: BackupStatus): string {
  switch (status.phrase.state) {
    case 'none':
      return copy.backup.phraseNone;
    case 'checked':
      return copy.backup.phraseChecked(shortDate(status.phrase.atMs));
    case 'imported':
      return copy.backup.phraseImported;
  }
}

export function fileLine(status: BackupStatus): string {
  return status.file === null
    ? copy.backup.fileNone
    : copy.backup.fileSaved(shortDate(status.file.atMs));
}

/** Shows what protects this persona and makes an encrypted backup file on request. */
export function BackupScreen({ onBack }: { onBack: () => void }) {
  const { vault, persona, nowMs } = useWallet();
  const status = useStore(persona, (data) => data.backup);
  const showPhrase = useShowRecoveryPhrase();
  const [progress, setProgress] = useState<Progress>('idle');

  async function save(): Promise<void> {
    setProgress('working');
    const sealed = await vault.sealBackup();
    if (sealed.status === 'cancelled') {
      setProgress('idle');
      return;
    }
    if (sealed.status === 'failed') {
      setProgress('failed');
      return;
    }
    const exported = await vault.exportBackup();
    if (exported === 'cancelled') {
      setProgress('idle');
      return;
    }
    if (exported === 'failed') {
      setProgress('failed');
      return;
    }
    persona.set((data) => ({ ...data, backup: markFileExported(data.backup, nowMs()) }));
    setProgress('idle');
  }

  return (
    <Screen title={copy.backup.title} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        <Row
          variant="setting"
          control="chevron"
          title={copy.backup.phraseRow}
          subtitle={phraseLine(status)}
          onPress={showPhrase}
          testID="backup-phrase"
        />
        <Row
          variant="setting"
          title={copy.backup.fileRow}
          subtitle={fileLine(status)}
          testID="backup-file"
        />
        {progress === 'failed' ? (
          <Banner variant="warning" title={copy.backup.saveFailed} message="" />
        ) : null}
        <Button
          label={status.file === null ? copy.backup.saveFile : copy.backup.updateFile}
          state={progress === 'working' ? 'loading' : 'default'}
          testID="backup-save"
          onPress={() => {
            void save();
          }}
        />
        <AppText variant="footnote" color="secondary">
          {copy.onboarding.backupFileBody}
        </AppText>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    gap: theme.space['3'],
  },
});
