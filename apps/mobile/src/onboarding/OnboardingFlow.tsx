import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { RadioCard } from '../components/RadioCard';
import { Sheet } from '../components/Sheet';
import { copy } from '../copy/copy';
import { useStore } from '../store/store';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import { createOnboarding, type BackupOutcome, type Onboarding } from './controller';
import { StepLayout } from './StepLayout';

export interface OnboardingFlowProps {
  vault: Vault;
  entry: 'welcome' | 'restore';
  /** The wallet exists and its session is open; `outcome` is what the persona should record. */
  onFinished: (outcome: BackupOutcome) => void;
  openSettings: () => void;
  sleep?: (ms: number) => Promise<void>;
  nowMs?: () => number;
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export function OnboardingFlow({
  vault,
  entry,
  onFinished,
  openSettings,
  sleep = wait,
  nowMs = Date.now,
}: OnboardingFlowProps) {
  const onboarding = useMemo(
    () => createOnboarding({ vault, sleep, nowMs }),
    [vault, sleep, nowMs],
  );
  useEffect(() => {
    onboarding.begin(entry);
  }, [onboarding, entry]);

  const { step, failure, duressFailed } = useStore(onboarding.state, (value) => value);
  const [choice, setChoice] = useState<'phrase' | 'file' | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 'welcome') return false;
      if (step === 'backup-choice') {
        if (!onboarding.provisioned()) setConfirmDiscard(true);
      } else if (step === 'import-choice') {
        onboarding.begin('welcome');
      }
      // Once keys exist, going back could create a second wallet over the first.
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, [step, onboarding]);

  return (
    <>
      <Step
        step={step}
        failure={failure}
        duressFailed={duressFailed}
        onboarding={onboarding}
        choice={choice}
        setChoice={setChoice}
        openSettings={openSettings}
        onOpen={() => {
          onFinished(onboarding.outcome());
        }}
      />
      <Sheet
        visible={confirmDiscard}
        title={copy.onboarding.discardTitle}
        onDismiss={() => {
          setConfirmDiscard(false);
        }}
        actions={
          <>
            <Button
              label={copy.onboarding.discard}
              variant="destructive"
              testID="discard"
              onPress={() => {
                setConfirmDiscard(false);
                setChoice(null);
                void onboarding.discard();
              }}
            />
            <Button
              label={copy.onboarding.keepGoing}
              variant="ghost"
              onPress={() => {
                setConfirmDiscard(false);
              }}
            />
          </>
        }
      >
        <AppText color="secondary">{copy.onboarding.discardBody}</AppText>
      </Sheet>
    </>
  );
}

interface StepProps {
  step: ReturnType<Onboarding['state']['get']>['step'];
  failure: ReturnType<Onboarding['state']['get']>['failure'];
  duressFailed: boolean;
  onboarding: Onboarding;
  choice: 'phrase' | 'file' | null;
  setChoice: (value: 'phrase' | 'file' | null) => void;
  openSettings: () => void;
  onOpen: () => void;
}

function Step({
  step,
  failure,
  duressFailed,
  onboarding,
  choice,
  setChoice,
  openSettings,
  onOpen,
}: StepProps) {
  const text = copy.onboarding;
  switch (step) {
    case 'welcome':
      return (
        <StepLayout
          testID="step-welcome"
          title={text.welcomeTitle}
          body={text.welcomeBody}
          actions={
            <>
              <Button
                label={text.create}
                testID="create"
                onPress={() => {
                  void onboarding.create();
                }}
              />
              <Button
                label={text.haveWallet}
                variant="secondary"
                testID="have-wallet"
                onPress={() => {
                  onboarding.chooseImport();
                }}
              />
              <AppText variant="footnote" color="tertiary" style={styles.center}>
                {text.welcomeFootnote}
              </AppText>
            </>
          }
        />
      );
    case 'import-choice':
      return (
        <StepLayout
          testID="step-import"
          title={text.importChoiceTitle}
          actions={
            <>
              <Button
                label={text.importPhrase}
                testID="import-phrase"
                onPress={() => {
                  void onboarding.importPhrase();
                }}
              />
              <Button
                label={text.importFile}
                variant="secondary"
                testID="import-file"
                onPress={() => {
                  void onboarding.restoreFile();
                }}
              />
              <Button
                label={copy.common.close}
                variant="ghost"
                onPress={() => {
                  onboarding.begin('welcome');
                }}
              />
            </>
          }
        >
          <AppText color="secondary">{text.importPhraseBody}</AppText>
          <AppText color="secondary">{text.importFileBody}</AppText>
        </StepLayout>
      );
    case 'making':
    case 'working':
      return (
        <StepLayout
          testID={`step-${step}`}
          title={step === 'making' ? text.makingTitle : text.working}
        >
          {step === 'making' ? <AppText color="secondary">{text.makingBody}</AppText> : null}
          <View accessibilityLabel={copy.common.loading}>
            <ActivityIndicator color={theme.color.text.secondary} />
          </View>
        </StepLayout>
      );
    case 'backup-choice':
      return (
        <StepLayout
          testID="step-backup"
          title={text.backupTitle}
          body={text.backupBody}
          actions={
            <>
              <Button
                label={text.continue}
                testID="backup-continue"
                state={choice === null ? 'disabled' : 'default'}
                onPress={() => {
                  if (choice !== null) void onboarding.continueWith(choice);
                }}
              />
              <Button
                label={text.doItLater}
                variant="ghost"
                testID="backup-later"
                onPress={() => {
                  void onboarding.skipBackup();
                }}
              />
            </>
          }
        >
          <RadioCard
            title={text.backupFileTitle}
            subtitle={text.backupFileBody}
            value={text.recommended}
            selected={choice === 'file'}
            onSelect={() => {
              setChoice('file');
            }}
            testID="backup-option-cloud"
          />
          <RadioCard
            title={text.backupPhraseTitle}
            subtitle={text.backupPhraseBody}
            selected={choice === 'phrase'}
            onSelect={() => {
              setChoice('phrase');
            }}
            testID="backup-option-manual"
          />
        </StepLayout>
      );
    case 'no-lock':
      return (
        <StepLayout
          testID="step-no-lock"
          title={text.noLockTitle}
          body={text.noLockBody}
          actions={
            <>
              <Button label={text.openSettings} variant="secondary" onPress={openSettings} />
              <Button
                label={text.continue}
                testID="no-lock-continue"
                onPress={() => {
                  onboarding.acknowledgeNoLock();
                }}
              />
            </>
          }
        />
      );
    case 'biometrics':
      return (
        <StepLayout
          testID="step-biometrics"
          title={text.biometricsTitle}
          body={text.biometricsBody}
          actions={
            <>
              <Button
                label={text.turnOn}
                testID="biometrics-on"
                onPress={() => {
                  void onboarding.turnOnBiometrics();
                }}
              />
              <Button
                label={text.notNow}
                variant="ghost"
                testID="biometrics-skip"
                onPress={() => {
                  void onboarding.skipBiometrics();
                }}
              />
            </>
          }
        />
      );
    case 'file-offer':
      return (
        <StepLayout
          testID="step-file-offer"
          title={text.fileOfferTitle}
          body={text.fileOfferBody}
          actions={
            <>
              <Button
                label={text.fileOfferAccept}
                testID="file-offer-accept"
                onPress={() => {
                  void onboarding.acceptFileOffer();
                }}
              />
              <Button
                label={text.skip}
                variant="ghost"
                testID="file-offer-skip"
                onPress={() => {
                  onboarding.declineFileOffer();
                }}
              />
            </>
          }
        />
      );
    case 'duress':
      return (
        <StepLayout
          testID="step-duress"
          title={text.secondPinTitle}
          body={text.secondPinBody}
          actions={
            <>
              <Button
                label={text.secondPinAction}
                variant="secondary"
                testID="duress-set"
                onPress={() => {
                  void onboarding.setDuress();
                }}
              />
              <Button
                label={text.skip}
                testID="duress-skip"
                onPress={() => {
                  onboarding.skipDuress();
                }}
              />
            </>
          }
        >
          {duressFailed ? (
            <AppText color="secondary" accessibilityLiveRegion="polite">
              {text.secondPinFailed}
            </AppText>
          ) : null}
        </StepLayout>
      );
    case 'done':
      return (
        <StepLayout
          testID="step-done"
          title={text.doneTitle}
          body={text.doneBody}
          actions={<Button label={text.openWallet} testID="open-wallet" onPress={onOpen} />}
        />
      );
    case 'failed':
      return (
        <StepLayout
          testID="step-failed"
          title={text.failedTitle}
          body={failure === null ? '' : text.failed[failure]}
          actions={
            <>
              <Button
                label={copy.common.retry}
                testID="failed-retry"
                onPress={() => {
                  void onboarding.retry();
                }}
              />
              <Button
                label={text.notNow}
                variant="ghost"
                testID="failed-skip"
                onPress={() => {
                  onboarding.skipFailure();
                }}
              />
            </>
          }
        />
      );
  }
}

const styles = StyleSheet.create({ center: { textAlign: 'center' } });
