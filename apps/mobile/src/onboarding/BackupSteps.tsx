import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { liveRegion } from '../components/a11y';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import type { BackupScore } from '../../modules/signer';
import { BackupPasswordPanel } from '../backup/BackupPasswordPanel';
import { Button } from '../components/Button';
import { MorphButton, type MorphPhase } from '../components/MorphButton';
import { backupPasswordCopy } from '../copy/backup';
import { GuardianMark } from '../components/GuardianMark';
import { ProgressLine } from '../components/ProgressLine';
import { RadioCard } from '../components/RadioCard';
import { useSlowOp } from '../components/useSlowOp';
import { onboardingCopy } from '../copy/onboarding';
import { theme } from '../theme';
import { StepLayout } from './StepLayout';
import { stepsOfSetup } from './CreateSteps';

export interface BackupStepProps {
  /** The words were opened but the check was not passed, so the choice is offered again. */
  wordsUnchecked: boolean;
  onContinue: (choice: 'phrase' | 'file') => void;
  onLater: () => void;
  onClose: () => void;
}

/** Two ways to back up, one of them chosen before Continue; the third is to do it later. */
export function BackupStep({ wordsUnchecked, onContinue, onLater, onClose }: BackupStepProps) {
  const text = onboardingCopy;
  const [choice, setChoice] = useState<'phrase' | 'file'>('phrase');
  return (
    <StepLayout
      testID="step-backup"
      title={text.backupTitle}
      body={text.backupBody}
      progress={{ step: 3, of: stepsOfSetup }}
      onClose={onClose}
      actions={
        <>
          <Button
            label={text.continue}
            testID="backup-continue"
            onPress={() => {
              onContinue(choice);
            }}
          />
          <Button label={text.later} variant="ghost" testID="backup-later" onPress={onLater} />
        </>
      }
    >
      {wordsUnchecked ? (
        <AppText color="secondary" {...liveRegion('polite')} testID="backup-error">
          {text.phraseNotChecked}
        </AppText>
      ) : null}
      <Announce message={wordsUnchecked ? text.phraseNotChecked : null} />
      <RadioCard
        icon="key"
        title={text.backupPhrase}
        subtitle={text.backupPhraseBody}
        tag={text.recommended}
        selected={choice === 'phrase'}
        onSelect={() => {
          setChoice('phrase');
        }}
        testID="backup-option-phrase"
      />
      <RadioCard
        icon="file"
        title={text.backupFile}
        subtitle={text.backupFileBody}
        selected={choice === 'file'}
        onSelect={() => {
          setChoice('file');
        }}
        testID="backup-option-file"
      />
    </StepLayout>
  );
}

export interface WordsStepProps {
  busy: boolean;
  onOpen: () => void;
}

/**
 * The twelve words and the quick check are native windows that block screenshots and recordings.
 * This is the screen behind them: it says what is opening and shows the wait.
 */
export function WordsStep({ busy, onOpen }: WordsStepProps) {
  const text = onboardingCopy;
  const slow = useSlowOp({ running: busy });
  return (
    <StepLayout
      align="center"
      testID="step-words"
      progress={{ step: 3, of: stepsOfSetup }}
      mark={<GuardianMark size="lg" mood="scan" decorative />}
      title={text.phraseWriteTitle}
      body={text.phraseWriteBody}
      actions={
        <Button
          label={text.phraseOpen}
          testID="words-open"
          state={busy && slow !== 'quick' ? 'loading' : 'default'}
          onPress={() => {
            if (!busy) onOpen();
          }}
        />
      }
    >
      <Announce message={busy ? text.phraseShowing : null} />
    </StepLayout>
  );
}

export interface FileBackupStepProps {
  busy: boolean;
  result: 'none' | 'saved' | 'failed';
  /** The native field kept the password: seal the file with it and hand it to the save screen. */
  onSave: () => void;
  onClose: () => void;
}

/**
 * The backup password is typed once in the native field with a four-bar meter under it; the save
 * button wakes at "Strong" and morphs through saving to the result, as the design draws it.
 */
export function FileBackupStep({ busy, result, onSave, onClose }: FileBackupStepProps) {
  const text = onboardingCopy;
  const words = backupPasswordCopy;
  const [attempt, setAttempt] = useState(0);
  const [signal, setSignal] = useState(0);
  const [score, setScore] = useState<BackupScore>(0);
  const slow = useSlowOp({ running: busy, attempt });
  const phase: MorphPhase = busy
    ? 'busy'
    : result === 'saved'
      ? 'done'
      : result === 'failed'
        ? 'error'
        : 'idle';
  const ready = score >= words.saveFrom;
  return (
    <StepLayout
      testID="step-file-backup"
      title={words.title}
      body={words.body}
      progress={{ step: 3, of: stepsOfSetup }}
      onClose={onClose}
      actions={
        <>
          {busy ? (
            <ProgressLine
              phase={slow}
              words={text.fileSaving}
              stuckWords={text.fileSavingStuck}
              actions={[
                {
                  label: text.keepWaiting,
                  onPress: () => {
                    setAttempt((count) => count + 1);
                  },
                },
              ]}
              testID="file-backup-slow"
            />
          ) : null}
          <MorphButton
            phase={phase}
            labels={words.save}
            testID="file-backup-save"
            {...(ready ? {} : { disabled: { reason: words.strength[0] } })}
            onPress={() => {
              setSignal((count) => count + 1);
            }}
          />
        </>
      }
    >
      <BackupPasswordPanel
        submitSignal={signal}
        frozen={phase !== 'idle'}
        onScore={setScore}
        onAccepted={onSave}
        onRefused={() => undefined}
      />
      {result === 'failed' ? (
        <AppText
          color="primary"
          style={styles.failed}
          {...liveRegion('polite')}
          testID="file-backup-message"
        >
          {text.fileFailed}
        </AppText>
      ) : null}
      <Announce message={result === 'failed' ? text.fileFailed : null} />
    </StepLayout>
  );
}

const styles = StyleSheet.create({
  failed: { color: theme.color.status.danger },
});
