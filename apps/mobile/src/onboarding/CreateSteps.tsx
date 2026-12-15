import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { VigilSecretField, type SecretOutcome } from '../../modules/signer';
import { liveRegion } from '../components/a11y';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { Icon } from '../components/Icon';
import { settle } from '../components/motion';
import { ProgressLine } from '../components/ProgressLine';
import { slowOpTimeouts } from '../components/slowOp';
import { useReducedMotion } from '../components/useReducedMotion';
import { useSlowOp } from '../components/useSlowOp';
import { onboardingCopy } from '../copy/onboarding';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import type { PasswordProblem } from './controller';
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
      mark={<GuardianMark size="lg" mood={done ? 'happy' : 'scan'} decorative />}
      title={title}
      {...(body === undefined ? {} : { body })}
    >
      <Announce message={title} />
      {securing ? null : (
        <AppText variant="footnote" color="tertiary" style={styles.centerText}>
          {text.makingStep}
        </AppText>
      )}
      {phase === 'stuck' || phase === 'explain' ? (
        <ProgressLine
          phase={phase}
          words={title}
          stuckWords={text.makingLonger}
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
  /** First entry or the repeat; the native field takes a different purpose for each. */
  entry: 'set' | 'confirm';
  problem: PasswordProblem;
  /** Changes each time a problem is reported, so the field shakes again. */
  problemCount: number;
  onResult: (result: SecretOutcome) => void;
  onBack: () => void;
  onClose: () => void;
}

/**
 * The password is typed in the native field, which draws the rules and the strength meter and
 * reports only an outcome. This screen asks for it twice and says in words what went wrong.
 */
export function PasswordStep({
  vault,
  entry,
  problem,
  problemCount,
  onResult,
  onBack,
  onClose,
}: PasswordStepProps) {
  useSecureScreen(vault);
  const text = onboardingCopy;
  const reduced = useReducedMotion();
  const shake = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  useEffect(() => {
    if (problem === null || problemCount === 0) return;
    haptic('error');
    if (reduced) return;
    shake.value = shakeKick;
    shake.value = settle(0, 'shake-field');
  }, [problemCount]);

  const message =
    problem === 'refused'
      ? text.passwordRefused
      : problem === 'mismatch'
        ? text.passwordMismatch
        : problem === 'failed'
          ? text.passwordFailed
          : null;

  return (
    <StepLayout
      testID={entry === 'set' ? 'step-password' : 'step-password-repeat'}
      title={entry === 'set' ? text.passwordTitle : text.passwordRepeatTitle}
      body={entry === 'set' ? text.passwordBody : text.passwordRepeatBody}
      progress={{ step: 1, of: stepsOfSetup }}
      {...(entry === 'set' ? {} : { onBack })}
      onClose={onClose}
    >
      <Animated.View style={style}>
        <VigilSecretField
          purpose={entry === 'set' ? 'set' : 'confirm_set'}
          submitLabel={entry === 'set' ? 'next' : 'continue'}
          style={styles.field}
          onResult={onResult}
        />
      </Animated.View>
      {message === null ? null : (
        <View style={styles.problem} {...liveRegion('assertive')}>
          <Icon name="alert" size={theme.size['icon-sm']} color={theme.color.status.danger} />
          <AppText variant="callout" style={styles.problemText} testID="password-problem">
            {message}
          </AppText>
          <Announce message={message} />
        </View>
      )}
    </StepLayout>
  );
}

/** The bar above setup counts the password, the biometrics offer and the backup. */
export const stepsOfSetup = 3;
const shakeKick = 14;

export interface BiometricsStepProps {
  kind: 'face' | 'touch' | 'fingerprint' | 'generic';
  status: 'idle' | 'on' | 'denied' | 'failed';
  onTurnOn: () => void;
  onSkip: () => void;
}

/** The plate sweeps a scan line while the system asks, then turns green. A refusal is said in words. */
export function BiometricsStep({ kind, status, onTurnOn, onSkip }: BiometricsStepProps) {
  const text = onboardingCopy;
  const reduced = useReducedMotion();
  const [pending, setPending] = useState(false);
  const line = useSharedValue(0);
  const lineStyle = useAnimatedStyle(() => ({
    opacity: line.value,
    top: `${String(22 + 56 * line.value)}%`,
  }));
  useEffect(() => {
    if (!pending || reduced) {
      cancelAnimation(line);
      line.value = 0;
      return;
    }
    line.value = withRepeat(withTiming(1, { duration: scanMs }), -1, true);
  }, [pending, reduced]);
  useEffect(() => {
    if (status !== 'idle') setPending(false);
  }, [status]);

  const on = status === 'on';
  const note =
    status === 'denied'
      ? text.biometricsDenied
      : status === 'failed'
        ? text.biometricsFailed
        : null;
  return (
    <StepLayout
      align="center"
      testID="step-biometrics"
      progress={{ step: 2, of: stepsOfSetup }}
      mark={
        <View style={[styles.plate, on ? styles.plateOn : undefined]} testID="biometrics-plate">
          <Animated.View style={[styles.scan, lineStyle]} />
          <Icon
            name={on ? 'checkCircle' : kind === 'face' ? 'faceid' : 'finger'}
            size={theme.size['guardian-md'] / 2}
            color={on ? theme.color.status.safe : theme.color.text.primary}
          />
        </View>
      }
      title={text.biometricsTitle}
      body={text.biometricsBody(kind)}
      actions={
        <>
          {note === null ? null : (
            <AppText color="secondary" style={styles.centerText} testID="biometrics-note">
              {note}
            </AppText>
          )}
          <Announce message={note} />
          <Button
            label={on ? text.biometricsDone : text.biometricsOn}
            testID="biometrics-on"
            state={pending && !on ? 'loading' : 'default'}
            onPress={() => {
              setPending(true);
              onTurnOn();
            }}
          />
          <Button label={text.notNow} variant="ghost" testID="biometrics-skip" onPress={onSkip} />
        </>
      }
    />
  );
}

const scanMs = 620;
const plateSize = 132;

const styles = StyleSheet.create({
  centerText: { textAlign: 'center' },
  field: { minHeight: theme.size['button-lg'] * 4, width: '100%' },
  problem: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  problemText: { color: theme.color.status.danger, flex: 1 },
  plate: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.plate,
    height: plateSize,
    justifyContent: 'center',
    overflow: 'hidden',
    width: plateSize,
  },
  plateOn: { backgroundColor: theme.color.status['safe-bg'] },
  scan: {
    backgroundColor: theme.color.text.primary,
    borderRadius: 1,
    height: 2,
    left: theme.space['5'] + 2,
    position: 'absolute',
    right: theme.space['5'] + 2,
  },
});
