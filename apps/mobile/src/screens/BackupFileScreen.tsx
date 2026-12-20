import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BackupPasswordPanel } from '../backup/BackupPasswordPanel';
import { liveRegion } from '../components/a11y';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { MorphButton } from '../components/MorphButton';
import { useMorphAction } from '../components/useMorphAction';
import { backupCopy, backupPasswordCopy } from '../copy/backup';
import { markFileExported } from '../store/persona';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { useWallets } from '../wallet/useWallets';
import { Screen } from './Screen';
import { useSecureScreen } from '../shell/useSecureScreen';
import type { BackupScore } from '../../modules/signer';

// "Saving" shows at least this long so a quick save still reads as one; "Saved" stays a moment.
const savingFloorMs = 1000;
const savedShowsMs = 700;

export interface BackupFileScreenProps {
  /** Leaves the page; `failed` says the last save did not finish. */
  onLeave: (failed: boolean) => void;
}

/**
 * The backup file's password and its save, on one page as the design draws them: the native field
 * with the four-bar meter, and a button that wakes at "Strong" and morphs through saving. The
 * password stays in the native field and is used by the save that follows it.
 */
export function BackupFileScreen({ onLeave }: BackupFileScreenProps) {
  const { vault, persona, nowMs } = useWallet();
  const { refresh: refreshWallets } = useWallets();
  useSecureScreen(vault);
  const copy = backupPasswordCopy;
  const action = useMorphAction(savingFloorMs);
  const [signal, setSignal] = useState(0);
  const [score, setScore] = useState<BackupScore>(0);
  const [failed, setFailed] = useState(false);
  const ready = score >= copy.saveFrom;

  useEffect(() => {
    if (action.phase !== 'done') return undefined;
    const timer = setTimeout(() => {
      onLeave(false);
    }, savedShowsMs);
    return () => {
      clearTimeout(timer);
    };
  }, [action.phase, onLeave]);

  function save(): void {
    void action.run(async () => {
      const sealed = await vault.sealBackup();
      if (sealed.status === 'cancelled') return 'cancelled';
      if (sealed.status === 'failed') {
        setFailed(true);
        return false;
      }
      const exported = await vault.exportBackup();
      if (exported === 'cancelled') return 'cancelled';
      if (exported === 'failed') {
        setFailed(true);
        return false;
      }
      persona.set((data) => ({ ...data, backup: markFileExported(data.backup, nowMs()) }));
      refreshWallets();
      setFailed(false);
      return true;
    });
  }

  return (
    <Screen
      title={backupCopy.sections.file}
      onBack={() => {
        onLeave(failed);
      }}
      footer={
        <View style={styles.footer}>
          <MorphButton
            phase={action.phase}
            labels={copy.save}
            testID="backup-file-save"
            {...(ready ? {} : { disabled: { reason: copy.strength[0] } })}
            onPress={() => {
              setSignal((count) => count + 1);
            }}
          />
        </View>
      }
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <AppText variant="title-1">{copy.title}</AppText>
        <AppText color="secondary">{copy.body}</AppText>
        <BackupPasswordPanel
          submitSignal={signal}
          frozen={action.phase !== 'idle'}
          onScore={setScore}
          onAccepted={save}
          onRefused={() => undefined}
        />
        {failed ? (
          <AppText
            variant="subhead"
            style={styles.error}
            {...liveRegion('polite')}
            testID="backup-file-message"
          >
            {backupCopy.banners.failed.message}
          </AppText>
        ) : null}
        <Announce message={failed ? backupCopy.banners.failed.message : null} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: theme.space['4'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
  },
  footer: { paddingHorizontal: theme.space['screen-gutter'] },
  error: { color: theme.color.status.danger },
});
