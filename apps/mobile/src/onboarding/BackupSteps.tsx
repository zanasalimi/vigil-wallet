import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { liveRegion } from '../components/a11y';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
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
  onSave: () => void;
  onClose: () => void;
}

/** The backup password is asked for in a native window; the file picker follows it. */
export function FileBackupStep({ busy, result, onSave, onClose }: FileBackupStepProps) {
  const text = onboardingCopy;
  const [attempt, setAttempt] = useState(0);
  const slow = useSlowOp({ running: busy, attempt });
  const message =
    result === 'saved' ? text.fileSaved : result === 'failed' ? text.fileFailed : null;
  return (
    <StepLayout
      testID="step-file-backup"
      title={text.filePasswordTitle}
      body={text.filePasswordBody}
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
          <Button
            label={text.fileSave}
            testID="file-backup-save"
            state={busy ? 'loading' : 'default'}
            onPress={onSave}
          />
        </>
      }
    >
      <AppText variant="footnote" color="tertiary">
        {text.backupFileBodyNoWords}
      </AppText>
      {message === null ? null : (
        <AppText
          color={result === 'failed' ? 'primary' : 'secondary'}
          style={result === 'failed' ? styles.failed : undefined}
          {...liveRegion('polite')}
          testID="file-backup-message"
        >
          {message}
        </AppText>
      )}
      <Announce message={message} />
    </StepLayout>
  );
}

const styles = StyleSheet.create({
  failed: { color: theme.color.status.danger },
});
