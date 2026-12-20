import { useState } from 'react';

import { VigilPhraseField } from '../../modules/signer';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { ProgressLine } from '../components/ProgressLine';
import { OptionRow } from '../components/OptionRow';
import { useSlowOp } from '../components/useSlowOp';
import { onboardingCopy } from '../copy/onboarding';
import { theme } from '../theme';
import { StepLayout } from './StepLayout';

export interface SourceStepProps {
  onChoose: (choice: 'phrase' | 'file') => void;
  onBack: () => void;
}

/** Recovery phrase or backup file; a tap on a row goes straight on. */
export function SourceStep({ onChoose, onBack }: SourceStepProps) {
  const text = onboardingCopy;
  return (
    <StepLayout
      testID="step-source"
      title={text.sourceTitle}
      body={text.sourceBody}
      onBack={onBack}
    >
      <OptionRow
        icon="key"
        title={text.sourcePhrase}
        subtitle={text.sourcePhraseBody}
        onPress={() => {
          onChoose('phrase');
        }}
        testID="source-phrase"
      />
      <OptionRow
        icon="file"
        title={text.sourceFile}
        subtitle={text.sourceFileBody}
        onPress={() => {
          onChoose('file');
        }}
        testID="source-file"
      />
    </StepLayout>
  );
}

export interface PhraseStepProps {
  busy: boolean;
  onEnter: () => void;
  onBack: () => void;
}

/**
 * The words go into a native field on this page that checks each one against the list and the
 * checksum; this screen only hears how many are in. Nothing the person types reaches JavaScript.
 */
export function PhraseStep({ busy, onEnter, onBack }: PhraseStepProps) {
  const text = onboardingCopy;
  const [complete, setComplete] = useState(false);
  const [height, setHeight] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const slow = useSlowOp({ running: busy, attempt });
  return (
    <StepLayout
      testID="step-phrase"
      title={text.phraseTitle}
      body={text.phraseBody}
      onBack={onBack}
      actions={
        <>
          <AppText variant="footnote" color="tertiary" testID="phrase-note">
            {text.phraseNote}
          </AppText>
          {busy ? (
            <ProgressLine
              phase={slow}
              words={text.phraseRestoring}
              stuckWords={text.phraseRestoringStuck}
              actions={[
                {
                  label: text.keepWaiting,
                  onPress: () => {
                    setAttempt((count) => count + 1);
                  },
                },
              ]}
              testID="phrase-slow"
            />
          ) : null}
          <Button
            label={text.phraseAction}
            testID="phrase-enter"
            state={busy ? 'loading' : complete ? 'default' : 'disabled'}
            {...(complete || busy ? {} : { reason: text.phraseIncomplete })}
            onPress={onEnter}
          />
        </>
      }
    >
      <VigilPhraseField
        style={{ height, marginTop: theme.space['2'] }}
        onState={(state) => {
          setComplete(state.complete);
          setHeight(state.height);
        }}
      />
    </StepLayout>
  );
}

export interface FileStepProps {
  busy: boolean;
  onChoose: () => void;
  onBack: () => void;
}

/** The picker, the file's password and the restore all happen natively; a cancelled picker is not an error. */
export function FileStep({ busy, onChoose, onBack }: FileStepProps) {
  const text = onboardingCopy;
  const [attempt, setAttempt] = useState(0);
  const slow = useSlowOp({ running: busy, attempt });
  return (
    <StepLayout
      testID="step-file"
      title={text.fileTitle}
      body={text.fileBody}
      onBack={onBack}
      actions={
        <>
          {busy ? (
            <ProgressLine
              phase={slow}
              words={text.fileReading}
              stuckWords={text.fileReadingStuck}
              actions={[
                {
                  label: text.keepWaiting,
                  onPress: () => {
                    setAttempt((count) => count + 1);
                  },
                },
                { label: text.fileChooseAnother, onPress: onChoose },
              ]}
              testID="file-slow"
            />
          ) : null}
          <Button
            label={text.fileAction}
            testID="file-choose"
            state={busy ? 'loading' : 'default'}
            onPress={onChoose}
          />
        </>
      }
    />
  );
}
