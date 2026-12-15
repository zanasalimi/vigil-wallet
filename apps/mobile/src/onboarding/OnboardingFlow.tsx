import { useEffect, useMemo, useState } from 'react';
import { BackHandler, Platform } from 'react-native';

import { Dialog } from '../components/Dialog';
import { onboardingCopy } from '../copy/onboarding';
import { NoScreenLock } from '../shell/DeviceStates';
import { useStore } from '../store/store';
import type { Vault } from '../vault/vault';
import { BackupStep, FileBackupStep, WordsStep } from './BackupSteps';
import { createOnboarding, type BackupOutcome } from './controller';
import { BiometricsStep, MakingStep, PasswordStep } from './CreateSteps';
import { DoneStep, FailedStep } from './EndSteps';
import { FileStep, PhraseStep, SourceStep } from './ImportSteps';
import { WelcomeStep } from './WelcomeStep';

export interface OnboardingFlowProps {
  vault: Vault;
  entry: 'welcome' | 'restore';
  /** The wallet exists and its session is open; `outcome` is what the persona should record. */
  onFinished: (outcome: BackupOutcome) => void;
  openSettings: () => void;
  /** The phone has no connection. Creating a wallet works offline, and the welcome screen says so. */
  offline?: boolean;
  sleep?: (ms: number) => Promise<void>;
  nowMs?: () => number;
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** The steps of setup, one screen at a time, driven by the controller's state. */
export function OnboardingFlow({
  vault,
  entry,
  onFinished,
  openSettings,
  offline = false,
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

  const state = useStore(onboarding.state, (value) => value);
  const { step } = state;
  const [source, setSource] = useState<'phrase' | 'file' | null>(null);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      switch (step) {
        case 'welcome':
          // Nothing behind the first screen: Back leaves the app.
          return false;
        case 'source':
        case 'no-lock':
          onboarding.goTo('welcome');
          return true;
        case 'phrase':
        case 'file':
          onboarding.goTo('source');
          return true;
        case 'password-repeat':
          onboarding.goTo('password');
          return true;
        case 'making':
        case 'password':
        case 'securing':
        case 'biometrics':
        case 'backup':
        case 'words':
        case 'file-backup':
          if (state.busy === null) onboarding.requestLeave();
          return true;
        case 'done':
        case 'failed':
          return true;
      }
    });
    return () => {
      subscription.remove();
    };
  }, [step, state.busy, onboarding]);

  const text = onboardingCopy;
  const leaving = state.leaving;
  const outcome = onboarding.outcome();

  return (
    <>
      {renderStep()}
      <Dialog
        visible={leaving !== null}
        title={
          leaving === 'stop'
            ? text.leave.stopTitle
            : leaving === 'later'
              ? text.laterTitle
              : text.leave.title
        }
        body={
          leaving === 'stop'
            ? text.leave.stopBody
            : leaving === 'later'
              ? text.laterBody
              : text.leave.body(text.leave.backupLost)
        }
        variant="neutral"
        testID="leave-dialog"
        confirm={{
          label:
            leaving === 'stop'
              ? text.leave.stop
              : leaving === 'later'
                ? text.laterLeave
                : text.leave.leave,
          onPress: () => {
            if (leaving === 'later') onboarding.confirmLater();
            else void onboarding.confirmLeave();
          },
        }}
        cancel={{
          label: leaving === 'later' ? text.laterStay : text.leave.stay,
          onPress: () => {
            onboarding.cancelLeaving();
          },
        }}
      />
    </>
  );

  function renderStep() {
    switch (step) {
      case 'welcome':
        return (
          <WelcomeStep
            offline={offline}
            onCreate={() => {
              void onboarding.create();
            }}
            onImport={() => {
              onboarding.goTo('source');
            }}
          />
        );
      case 'source':
        return (
          <SourceStep
            choice={source}
            onChoose={setSource}
            onContinue={() => {
              if (source !== null) onboarding.chooseSource(source);
            }}
            onBack={() => {
              onboarding.goTo('welcome');
            }}
          />
        );
      case 'phrase':
        return (
          <PhraseStep
            busy={state.busy === 'phrase'}
            onEnter={() => {
              void onboarding.enterPhrase();
            }}
            onBack={() => {
              onboarding.goTo('source');
            }}
          />
        );
      case 'file':
        return (
          <FileStep
            busy={state.busy === 'file'}
            onChoose={() => {
              if (state.busy === null) void onboarding.restoreFile();
            }}
            onBack={() => {
              onboarding.goTo('source');
            }}
          />
        );
      case 'no-lock':
        return (
          <NoScreenLock
            openSettings={openSettings}
            check={() => onboarding.hasScreenLock()}
            onResolved={() => {
              void onboarding.continueAfterLock();
            }}
          />
        );
      case 'making':
        return (
          <MakingStep
            restoring={outcome.restored}
            done={state.makingDone}
            onTimeout={() => {
              onboarding.timeOut();
            }}
          />
        );
      case 'securing':
        return (
          <MakingStep
            securing
            restoring={outcome.restored}
            done={false}
            onTimeout={() => {
              onboarding.timeOut();
            }}
          />
        );
      case 'password':
      case 'password-repeat':
        return (
          <PasswordStep
            key={step}
            vault={vault}
            entry={step === 'password' ? 'set' : 'confirm'}
            problem={state.passwordProblem}
            problemCount={state.problemCount}
            onResult={(result) => {
              void onboarding.passwordResult(step === 'password' ? 'set' : 'confirm', result);
            }}
            onBack={() => {
              onboarding.goTo('password');
            }}
            onClose={() => {
              onboarding.requestLeave();
            }}
          />
        );
      case 'biometrics':
        return (
          <BiometricsStep
            kind={Platform.OS === 'ios' ? 'face' : 'fingerprint'}
            status={state.biometrics}
            onTurnOn={() => {
              void onboarding.turnOnBiometrics();
            }}
            onSkip={() => {
              onboarding.skipBiometrics();
            }}
          />
        );
      case 'backup':
        return (
          <BackupStep
            wordsUnchecked={state.wordsUnchecked}
            onContinue={(choice) => {
              void onboarding.chooseBackup(choice);
            }}
            onLater={() => {
              onboarding.askLater();
            }}
            onClose={() => {
              onboarding.requestLeave();
            }}
          />
        );
      case 'words':
        return (
          <WordsStep
            busy={state.busy === 'words'}
            onOpen={() => {
              void onboarding.chooseBackup('phrase');
            }}
          />
        );
      case 'file-backup':
        return (
          <FileBackupStep
            busy={state.busy === 'file-backup'}
            result={state.fileResult}
            onSave={() => {
              void onboarding.chooseBackup('file');
            }}
            onClose={() => {
              onboarding.requestLeave();
            }}
          />
        );
      case 'done':
        return (
          <DoneStep
            backedUp={outcome.phrase !== 'none' || outcome.fileAtMs !== null}
            onOpen={() => {
              onFinished(onboarding.outcome());
            }}
          />
        );
      case 'failed':
        return (
          <FailedStep
            failure={state.failure ?? 'keys'}
            offline={offline}
            onAction={() => {
              void onboarding.failureAction();
            }}
          />
        );
    }
  }
}
