import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { HeroCard, type HeroLead } from '../components/HeroCard';
import { Icon, type IconName } from '../components/Icon';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { SettingsGroup } from '../components/SettingsGroup';
import { useAsyncAction } from '../components/useAsyncAction';
import { useSlowOp } from '../components/useSlowOp';
import { backupCopy } from '../copy/backup';
import { isBackedUp, markPhraseChecked, type BackupStatus } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { fullDate } from '../wallet/backupSummary';
import { useWallet } from '../wallet/context';
import { guardsAVault } from '../vaultbook/bookStore';
import { guardianOwnerNames, joinNames } from '../vaultbook/names';
import { useWallets } from '../wallet/useWallets';
import { Screen } from './Screen';

export interface BackupScreenProps {
  onBack: () => void;
  onShowGuardianWords: () => void;
  /** Opens the page where the file's password is typed and the file is saved. */
  onSaveFile: () => void;
  /** The last save did not finish: the page opens with the banner and the warning hero. */
  failed?: boolean;
}

interface Gaps {
  fileStale: boolean;
  /** This phone guards a vault, so its guardian words are part of being backed up. */
  guarding: boolean;
  guardianDone: boolean;
}

function heroFor(
  status: BackupStatus,
  failed: boolean,
  gaps: Gaps,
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
  const todo: string[] = [];
  if (status.phrase.state === 'none') todo.push(copy.todo.words);
  if (status.file === null) todo.push(copy.todo.file);
  else if (gaps.fileStale) todo.push(copy.todo.fileStale);
  if (gaps.guarding && !gaps.guardianDone) todo.push(copy.todo.guardian);
  // The file check also narrows the type for the success case below.
  if (todo.length > 0 || status.file === null) {
    return {
      title: copy.partial,
      subtitle: copy.todoLine(joinNames(todo)),
      lead: { kind: 'eyes', mood: 'warn' },
      warning: true,
    };
  }
  // Words typed in at a restore have no date to name, so only the file's is said.
  const file = fullDate(status.file.atMs);
  return {
    title: copy.ok,
    subtitle:
      status.phrase.state === 'checked'
        ? copy.both(fullDate(status.phrase.atMs), file)
        : copy.fileOnly(file),
    lead: { kind: 'eyes', mood: 'happy' },
    warning: false,
  };
}

/** Two backups, each with its own words and its own status, so the two sets are never confused. */
export function BackupScreen({
  onBack,
  onShowGuardianWords,
  onSaveFile,
  failed = false,
}: BackupScreenProps) {
  const { vault, persona, nowMs, book, connectivity } = useWallet();
  const status = useStore(persona, (data) => data.backup);
  const guardianWords = useStore(persona, (data) => data.guardianWords);
  const offline = useStore(connectivity, (state) => state.offline);
  const pairings = useStore(book.store, (state) => state.book);
  const { running, run } = useAsyncAction();
  const [attempt, setAttempt] = useState(0);
  const [failedAt] = useState<number | null>(failed ? nowMs() : null);
  const phase = useSlowOp({ running, attempt });
  const owners = guardianOwnerNames(pairings);
  const guarding = guardsAVault(pairings);
  const { state: walletsState } = useWallets();
  // An import or a change to the list since the file was saved: the file no longer holds every wallet.
  const fileStale = walletsState.status === 'ready' && walletsState.backupStale;

  function reveal(): void {
    void run(async () => {
      const result = await vault.showRecoveryPhrase();
      if (result === 'checked') {
        persona.set((data) => ({ ...data, backup: markPhraseChecked(data.backup, nowMs()) }));
      }
    });
  }

  const guardianDone = guardianWords.state === 'checked';
  const hero = heroFor(status, failedAt !== null, { fileStale, guarding, guardianDone });
  const explain = phase === 'explain' || phase === 'stuck' || phase === 'timeout';
  const glyph = (name: IconName) => (
    <Icon name={name} size={theme.size['icon-md']} color={theme.color.text.secondary} />
  );
  const wordsDone = status.phrase.state !== 'none';
  const fileLine =
    failedAt !== null
      ? backupCopy.file.failed(fullDate(failedAt))
      : fileStale
        ? backupCopy.file.stale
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
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        {failedAt !== null ? (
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
            <Button
              size="sm"
              variant="secondary"
              width="auto"
              label={fileStale ? backupCopy.file.button.stale : backupCopy.file.button.idle}
              onPress={onSaveFile}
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
