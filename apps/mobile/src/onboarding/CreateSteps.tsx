import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { VigilSecretField, type SecretOutcome } from '../../modules/signer';
import { liveRegion } from '../components/a11y';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { BiometricPlate } from '../components/BiometricPlate';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { Icon } from '../components/Icon';
import { ProgressLine } from '../components/ProgressLine';
import { slowOpTimeouts } from '../components/slowOp';
import { secretPairHeight } from '../components/secretFieldSizes';
import { useSlowOp } from '../components/useSlowOp';
import { onboardingCopy } from '../copy/onboarding';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import type { PasswordProblem } from './controller';
import { useLayout } from '../layout/useLayout';
import { useEyesSize, useOnboardingMetrics } from './metrics';
import { StepLayout } from './StepLayout';

export interface MakingStepProps {
  /** Restoring from a phrase says so in the title. */
  restoring: boolean;
  /** The keys are made: the screen says "Done" for a moment and the mark smiles. */
  done: boolean;
  /** Securing the password reads like making keys but says what it is doing. */
  securing?: boolean;
  /** Thirty seconds without an answer is a plain error. */
  onTimeout: () => void;
}

/** Making the keys and securing the wallet: the guardian scans, and the words are never only a bar. */
export function MakingStep({ restoring, done, securing = false, onTimeout }: MakingStepProps) {
  const eyes = useEyesSize();
  const text = onboardingCopy;
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({
    running: !done,
    timeoutMs: slowOpTimeouts.chainRead,
    attempt,
  });
  const failed = useRef(false);
  useEffect(() => {
    if (phase === 'timeout' && !failed.current) {
      failed.current = true;
      onTimeout();
    }
  }, [phase, onTimeout]);
  useEffect(() => {
    if (done) haptic('success');
  }, [done]);

  const sealed = Platform.OS === 'ios' ? text.sealedIos : text.sealedAndroid;
  const title = securing
    ? text.passwordSecuring
    : done
      ? text.makingDone
      : restoring
        ? text.restoringTitle
        : text.makingTitle;
  const body = securing ? undefined : done ? sealed : text.makingBody;
  return (
    <StepLayout
      align="center"
      testID={securing ? 'step-securing' : 'step-making'}
      mark={<GuardianMark size={eyes} mood={done ? 'happy' : 'scan'} decorative />}
      title={title}
      {...(body === undefined ? {} : { body })}
    >
      <Announce message={title} />
      {phase === 'stuck' || phase === 'explain' ? (
        <ProgressLine
          phase={phase}
          words={title}
          stuckWords={text.makingLonger}
          align="center"
          actions={[
            {
              label: text.keepWaiting,
              onPress: () => {
                setAttempt((count) => count + 1);
              },
            },
          ]}
          testID="making-slow"
        />
      ) : null}
    </StepLayout>
  );
}

export interface PasswordStepProps {
  vault: Pick<Vault, 'setScreenSecure'>;
  problem: PasswordProblem;
  onResult: (result: SecretOutcome) => void;
  onClose: () => void;
}

/**
 * The password and its repeat are typed in one native field, which draws the rules, the strength
 * meter and the mismatch itself and reports only an outcome. This screen words a failure to save.
 */
export function PasswordStep({ vault, problem, onResult, onClose }: PasswordStepProps) {
  useSecureScreen(vault);
  const text = onboardingCopy;
  const ios = Platform.OS === 'ios';

  return (
    <StepLayout
      testID="step-password"
      title={text.passwordTitle}
      body={text.passwordBody(ios ? 'Face ID' : 'your fingerprint')}
      progress={{ step: 1, of: stepsOfSetup }}
      onClose={onClose}
    >
      <VigilSecretField
        purpose="set"
        submitLabel="continue"
        repeat
        style={styles.field}
        onResult={onResult}
      />
      {problem === null ? null : (
        <View style={styles.problem} {...liveRegion('assertive')}>
          <Icon name="alert" size={theme.size['icon-sm']} color={theme.color.status.danger} />
          <AppText variant="callout" style={styles.problemText} testID="password-problem">
            {text.passwordFailed}
          </AppText>
          <Announce message={text.passwordFailed} />
        </View>
      )}
    </StepLayout>
  );
}

/** The bar above setup counts the password, the biometrics offer and the backup. */
export const stepsOfSetup = 3;

export interface BiometricsStepProps {
  kind: 'face' | 'touch' | 'fingerprint' | 'generic';
  status: 'idle' | 'on' | 'denied' | 'failed';
  /** Settles when the system prompt has closed, whatever it answered. */
  onTurnOn: () => Promise<void>;
  onSkip: () => void;
}

/** The plate sweeps a scan line while the system asks, then turns green. A refusal is said in words. */
export function BiometricsStep({ kind, status, onTurnOn, onSkip }: BiometricsStepProps) {
  const text = onboardingCopy;
  const metrics = useOnboardingMetrics();
  const { compactHeight } = useLayout();
  const ios = Platform.OS === 'ios';
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (status !== 'idle') setPending(false);
  }, [status]);

  const on = status === 'on';
  const note =
    status === 'denied'
      ? text.biometricsDenied(kind, ios)
      : status === 'failed'
        ? text.biometricsFailed
        : null;
  return (
    <StepLayout
      align="center"
      anchor="top"
      testID="step-biometrics"
      progress={{ step: 2, of: stepsOfSetup }}
      mark={
        <BiometricPlate
          size={compactHeight ? 'pageCompact' : 'page'}
          sensor={kind === 'face' ? 'face' : 'finger'}
          phase={on ? 'on' : pending ? 'scanning' : 'idle'}
          testID="biometrics-plate"
        />
      }
      markTop={metrics.biometricPlateTop}
      markGap={metrics.biometricPlateBottom}
      title={text.biometricsTitle(kind, ios)}
      body={status === 'denied' ? text.biometricsDenied(kind, ios) : text.biometricsBody(ios)}
      actions={
        <>
          {status === 'failed' && note !== null ? (
            <AppText color="secondary" style={styles.centerText} testID="biometrics-note">
              {note}
            </AppText>
          ) : null}
          <Announce message={note} />
          <Button
            label={on ? text.biometricsDone : text.biometricsOn}
            testID="biometrics-on"
            onPress={() => {
              if (pending || on) return;
              setPending(true);
              // A closed prompt leaves the status unchanged, so the button frees itself here.
              void onTurnOn().finally(() => {
                setPending(false);
              });
            }}
          />
          <Button label={text.notNow} variant="ghost" testID="biometrics-skip" onPress={onSkip} />
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  centerText: { textAlign: 'center' },
  // Android lays the field out inside its minimum; iOS needs the whole pair's height or the lower
  // rows, with the button, fall outside the view and take no touches.
  // The native field cannot be measured from here, so both platforms reserve its full height,
  // Continue button included; a smaller box clips the button off the page.
  field: { height: secretPairHeight, width: '100%' },
  problem: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  problemText: { color: theme.color.status.danger, flex: 1 },
});
