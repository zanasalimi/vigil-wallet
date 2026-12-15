import { useEffect, useState } from 'react';
import { BackHandler, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { VigilSecretField, type SecretOutcome } from '../../modules/signer';
import { Announce } from '../components/Announce';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { HoldButton } from '../components/HoldButton';
import { IconPlate } from '../components/IconPlate';
import { settle } from '../components/motion';
import { ProgressLine } from '../components/ProgressLine';
import { useReducedMotion } from '../components/useReducedMotion';
import { useSlowOp } from '../components/useSlowOp';
import { componentCopy } from '../copy/components';
import { migrationCopy } from '../copy/migration';
import type { Shell } from '../shell/controller';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import { StepLayout } from './StepLayout';

type Part = 'choose' | 'repeat' | 'second' | 'done';

export interface PasswordMigrationProps {
  shell: Pick<Shell, 'finishMigration'>;
  vault: Pick<Vault, 'setScreenSecure' | 'setSecondPassword'>;
}

const shakeKick = 14;
const total = 2;

/**
 * The first unlock after the update that replaces the PIN. The old PIN is already checked, so the
 * native field only asks for the new password, twice; then the second-password question is asked.
 * It cannot be skipped or closed, and both wallets see the same steps, words and timing.
 */
export function PasswordMigration({ shell, vault }: PasswordMigrationProps) {
  useSecureScreen(vault);
  const reduced = useReducedMotion();
  const [part, setPart] = useState<Part>('choose');
  const [problem, setProblem] = useState<'failed' | 'second' | null>(null);
  const [working, setWorking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const slow = useSlowOp({ running: working, attempt });
  const shake = useSharedValue(0);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  const copy = migrationCopy;

  useEffect(() => {
    // The step has no way out: Back does nothing, so the old PIN is never left half replaced.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => {
      subscription.remove();
    };
  }, []);

  function refuse(kind: 'failed' | 'second') {
    haptic('error');
    setProblem(kind);
    if (reduced) return;
    shake.value = shakeKick;
    shake.value = settle(0, 'shake-field');
  }

  function onField(result: SecretOutcome) {
    if (result.outcome !== 'done') {
      refuse('failed');
      return;
    }
    setProblem(null);
    if (part === 'choose') {
      setPart('repeat');
      return;
    }
    haptic('success');
    setPart('second');
  }

  async function setSecond() {
    setProblem(null);
    setWorking(true);
    try {
      const result = await vault.setSecondPassword();
      if (result === 'set') {
        haptic('success');
        setPart('done');
      } else if (result === 'failed') refuse('second');
    } finally {
      setWorking(false);
    }
  }

  const stepNumber = part === 'second' ? 2 : 1;
  const stepLine = copy.step(stepNumber, total);
  const centred = part === 'second' || part === 'done';
  const message =
    problem === 'failed' ? copy.failed : problem === 'second' ? copy.secondFailed : null;

  return (
    <StepLayout
      testID={
        part === 'done'
          ? 'migration-done'
          : part === 'second'
            ? 'migration-second'
            : 'migration-password'
      }
      title={part === 'done' ? copy.doneTitle : part === 'second' ? copy.secondTitle : copy.title}
      body={part === 'done' ? copy.doneBody : part === 'second' ? copy.secondBody : copy.body}
      align={centred ? 'center' : 'start'}
      {...(part === 'done' ? {} : { barTitle: stepLine })}
      {...(part === 'second'
        ? { mark: <IconPlate icon="lock" /> }
        : part === 'done'
          ? { mark: <GuardianMark size="lg" mood="ok" decorative /> }
          : {})}
      actions={
        part === 'second' ? (
          <>
            {working ? (
              <ProgressLine
                phase={slow}
                words={copy.securing}
                stuckWords={copy.securingStuck}
                actions={[
                  {
                    label: componentCopy.slowOp.keepWaiting,
                    onPress: () => {
                      setAttempt((count) => count + 1);
                    },
                  },
                ]}
                testID="migration-slow"
              />
            ) : null}
            <HoldButton
              label={copy.setSecond}
              verb={copy.holdVerb}
              state={working ? 'loading' : 'default'}
              testID="migration-set-second"
              onConfirm={() => {
                void setSecond();
              }}
            />
            <Button
              label={copy.skip}
              variant="ghost"
              state={working ? 'disabled' : 'default'}
              testID="migration-skip"
              onPress={() => {
                setPart('done');
              }}
            />
          </>
        ) : part === 'done' ? (
          <Button
            label={copy.open}
            testID="migration-open"
            onPress={() => {
              void shell.finishMigration();
            }}
          />
        ) : undefined
      }
    >
      <Announce
        message={
          part === 'done'
            ? copy.doneTitle
            : `${stepLine}. ${part === 'second' ? copy.secondTitle : copy.title}`
        }
      />
      {part === 'second' || part === 'done' ? null : (
        <Animated.View style={shakeStyle}>
          <VigilSecretField
            key={part}
            purpose={part === 'choose' ? 'change' : 'confirm_set'}
            submitLabel={part === 'choose' ? 'next' : 'continue'}
            style={styles.field}
            onResult={onField}
          />
        </Animated.View>
      )}
      {message === null ? null : (
        <Banner variant="danger" title={message} message="" testID="migration-problem" />
      )}
    </StepLayout>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: theme.size['button-lg'] * 4, width: '100%' },
});
