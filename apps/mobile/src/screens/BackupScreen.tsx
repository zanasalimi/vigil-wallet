import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { HeroCard, type HeroLead } from '../components/HeroCard';
import { Icon, type IconName } from '../components/Icon';
import { MorphButton } from '../components/MorphButton';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { SettingsGroup } from '../components/SettingsGroup';
import { useAsyncAction } from '../components/useAsyncAction';
import { useMorphAction } from '../components/useMorphAction';
import { useSlowOp } from '../components/useSlowOp';
import { backupCopy } from '../copy/backup';
import {
  isBackedUp,
  markFileExported,
  markPhraseChecked,
  type BackupStatus,
} from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { fullDate } from '../wallet/backupSummary';
import { useWallet } from '../wallet/context';
import { guardsAVault } from '../vaultbook/bookStore';
import { guardianOwnerNames, joinNames } from '../vaultbook/names';
import { Screen } from './Screen';

export interface BackupScreenProps {
  onBack: () => void;
  onShowGuardianWords: () => void;
}

// The file button stays on "Saved" for a moment, then offers the save again.
const savedShowsMs = 1500;
// "Saving" shows for at least this long so a quick save still reads as one.
const savingFloorMs = 1000;

function heroFor(
  status: BackupStatus,
  failed: boolean,
): { title: string; subtitle: string; lead: HeroLead; warning: boolean } {
  const copy = backupCopy.hero;
  if (failed) {
    return {
      title: copy.failed,
      subtitle: copy.failedLine,
      lead: { kind: 'eyes', mood: 'warn' },
      warning: true,
    };
  }
  if (!isBackedUp(status)) {
    return {
      title: copy.none,
      subtitle: copy.noneLine,
      lead: { kind: 'eyes', mood: 'warn' },
      warning: true,
    };
  }
  const words = status.phrase.state === 'checked' ? fullDate(status.phrase.atMs) : null;
  const file = status.file === null ? null : fullDate(status.file.atMs);
  let subtitle: string = copy.imported;
  if (words !== null && file !== null) subtitle = copy.both(words, file);
  else if (words !== null) subtitle = copy.wordsOnly(words);
  else if (file !== null) subtitle = copy.fileOnly(file);
  return {
    title: copy.ok,
    subtitle,
    lead: { kind: 'eyes', mood: 'happy' },
    warning: false,
  };
}

/** Two backups, each with its own words and its own status, so the two sets are never confused. */
export function BackupScreen({ onBack, onShowGuardianWords }: BackupScreenProps) {
  const { vault, persona, nowMs, book, connectivity } = useWallet();
  const status = useStore(persona, (data) => data.backup);
  const guardianWords = useStore(persona, (data) => data.guardianWords);
  const offline = useStore(connectivity, (state) => state.offline);
  const pairings = useStore(book.store, (state) => state.book);
  const { running, run } = useAsyncAction();
  const [attempt, setAttempt] = useState(0);
  const [failedAt, setFailedAt] = useState<number | null>(null);
  const phase = useSlowOp({ running, attempt });
  const file = useMorphAction(savingFloorMs);
  const owners = guardianOwnerNames(pairings);
  const guarding = guardsAVault(pairings);

  useEffect(() => {
    if (file.phase !== 'done') return undefined;
    const timer = setTimeout(file.reset, savedShowsMs);
    return () => {
      clearTimeout(timer);
    };
  }, [file.phase, file.reset]);

  function reveal(): void {
    void run(async () => {
      const result = await vault.showRecoveryPhrase();
      if (result === 'checked') {
        persona.set((data) => ({ ...data, backup: markPhraseChecked(data.backup, nowMs()) }));
      }
    });
  }

  function save(): void {
    void file.run(async () => {
      const sealed = await vault.sealBackup();
      if (sealed.status === 'cancelled') return 'cancelled';
      if (sealed.status === 'failed') {
        setFailedAt(nowMs());
        return false;
      }
      const exported = await vault.exportBackup();
      if (exported === 'cancelled') return 'cancelled';
      if (exported === 'failed') {
        setFailedAt(nowMs());
        return false;
      }
      persona.set((data) => ({ ...data, backup: markFileExported(data.backup, nowMs()) }));
      setFailedAt(null);
      return true;
    });
  }

  const failed = failedAt !== null;
  const hero = heroFor(status, failed);
  const explain = phase === 'explain' || phase === 'stuck' || phase === 'timeout';
  const glyph = (name: IconName) => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );
  const wordsDone = status.phrase.state !== 'none';
  const guardianDone = guardianWords.state === 'checked';
  const fileLine =
    failedAt !== null
      ? backupCopy.file.failed(fullDate(failedAt))
      : status.file === null
        ? backupCopy.file.none
        : backupCopy.file.saved(fullDate(status.file.atMs));
  const guardianLine = guardianDone
    ? backupCopy.guardian.ok(fullDate(guardianWords.atMs))
    : guarding
      ? backupCopy.guardian.needed(
          owners.length > 0 ? joinNames(owners) : backupCopy.guardian.ownersFallback,
        )
      : backupCopy.guardian.notYet;

  return (
    <Screen title={backupCopy.title} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        {failed ? (
          <View style={styles.banner}>
            <Banner
              variant="danger"
              title={backupCopy.banners.failed.title}
              message={backupCopy.banners.failed.message}
              testID="backup-failed"
            />
          </View>
        ) : null}
        {offline ? (
          <View style={styles.banner}>
            <Banner
              variant="info"
              icon="wifiOff"
              title={backupCopy.banners.offline.title}
              message={backupCopy.banners.offline.message}
              testID="backup-offline"
            />
          </View>
        ) : null}
        <HeroCard
          title={hero.title}
          subtitle={hero.subtitle}
          lead={hero.lead}
          tone={hero.warning ? 'warning' : 'neutral'}
          testID="backup-hero"
        />

        <SectionHeader title={backupCopy.sections.words} />
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('key')}
            title={backupCopy.words.row}
            subtitle={
              status.phrase.state === 'checked'
                ? backupCopy.words.done(fullDate(status.phrase.atMs))
                : wordsDone
                  ? backupCopy.words.imported
                  : backupCopy.words.missing
            }
            badge={
              wordsDone
                ? { label: backupCopy.words.badgeDone, variant: 'safe' }
                : { label: backupCopy.words.badgeMissing, variant: 'neutral' }
            }
            state={running && phase !== 'quick' ? 'loading' : 'default'}
            onPress={reveal}
            testID="backup-phrase"
          />
        </SettingsGroup>
        {running && explain ? (
          <View style={styles.wait}>
            <AppText variant="footnote" color="secondary" accessibilityLiveRegion="polite">
              {phase === 'explain' ? backupCopy.opening : backupCopy.stuck}
            </AppText>
            <Announce message={phase === 'explain' ? backupCopy.opening : null} />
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

        <SectionHeader title={backupCopy.sections.file} />
        <SettingsGroup>
          <View style={styles.fileRow} testID="backup-file-row">
            {glyph('file')}
            <View style={styles.fileText}>
              <AppText variant="body">{backupCopy.file.row}</AppText>
              <AppText variant="footnote" color="tertiary">
                {fileLine}
              </AppText>
            </View>
            <MorphButton
              size="sm"
              variant="secondary"
              phase={file.phase}
              labels={{
                idle: backupCopy.file.button.idle,
                busy: backupCopy.file.button.busy,
                done: backupCopy.file.button.done,
                error: backupCopy.file.button.error,
              }}
              onPress={save}
              testID="backup-file"
            />
          </View>
        </SettingsGroup>

        <SectionHeader title={backupCopy.sections.guardian} />
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            leading={glyph('guardian')}
            title={backupCopy.guardian.row}
            subtitle={guardianLine}
            badge={
              guardianDone
                ? { label: backupCopy.guardian.done, variant: 'safe' }
                : { label: backupCopy.guardian.missing, variant: guarding ? 'warning' : 'neutral' }
            }
            onPress={onShowGuardianWords}
            testID="backup-guardian-show"
          />
        </SettingsGroup>
        <AppText variant="footnote" color="tertiary" style={styles.note}>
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
  },
  banner: { marginBottom: theme.space['3'] },
  fileRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3.5'],
    minHeight: theme.size['row-min'],
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['3'],
  },
  fileText: { flex: 1, gap: theme.space['0.5'] },
  note: { marginHorizontal: theme.space['1'], marginTop: theme.space['3.5'] },
  wait: {
    alignItems: 'flex-start',
    gap: theme.space['2'],
    marginTop: theme.space['2'],
    paddingHorizontal: theme.space['1'],
  },
});
