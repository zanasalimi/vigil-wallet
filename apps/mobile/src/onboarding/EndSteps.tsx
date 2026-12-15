import { StyleSheet } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { onboardingCopy, type FailureCode } from '../copy/onboarding';
import { StepLayout } from './StepLayout';

export interface DoneStepProps {
  backedUp: boolean;
  onOpen: () => void;
}

/** The wallet is ready. If the backup was put off, the reminder on Home is mentioned once here. */
export function DoneStep({ backedUp, onOpen }: DoneStepProps) {
  const text = onboardingCopy;
  return (
    <StepLayout
      align="center"
      testID="step-done"
      mark={<GuardianMark size="xl" mood="ok" decorative />}
      title={text.doneTitle}
      body={text.doneBody}
      actions={<Button label={text.openWallet} testID="open-wallet" onPress={onOpen} />}
    >
      {backedUp ? null : (
        <AppText variant="footnote" color="secondary" style={styles.center} testID="done-reminder">
          {text.doneBackupLater}
        </AppText>
      )}
      <AppText variant="footnote" color="tertiary" style={styles.center}>
        {text.doneNetwork}
      </AppText>
    </StepLayout>
  );
}

export interface FailedStepProps {
  failure: FailureCode;
  offline: boolean;
  onAction: () => void;
}

/** What happened and the one thing to do next. "Alerts" failures let the person carry on. */
export function FailedStep({ failure, offline, onAction }: FailedStepProps) {
  const entry = onboardingCopy.failed[failure];
  return (
    <StepLayout
      testID="step-failed"
      mark={<GuardianMark size="lg" mood="warn" decorative />}
      align="center"
      title={entry.title}
      body={entry.body}
      actions={<Button label={entry.action} testID="failed-action" onPress={onAction} />}
    >
      {offline ? (
        <AppText variant="footnote" color="secondary" style={styles.center} testID="failed-offline">
          {onboardingCopy.failedOffline}
        </AppText>
      ) : null}
    </StepLayout>
  );
}

const styles = StyleSheet.create({ center: { textAlign: 'center' } });
