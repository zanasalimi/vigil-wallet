import { useEffect, useState } from 'react';
import { BackHandler, StyleSheet } from 'react-native';

import { VigilSecretField, type SecretOutcome } from '../../modules/signer';
import { Announce } from '../components/Announce';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { HoldButton } from '../components/HoldButton';
import { IconPlate } from '../components/IconPlate';
import { ProgressLine } from '../components/ProgressLine';
import { Toast } from '../components/Toast';
import { useSlowOp } from '../components/useSlowOp';
import { componentCopy } from '../copy/components';
import { migrationCopy } from '../copy/migration';
import type { Shell } from '../shell/controller';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import { StepLayout } from './StepLayout';

type Part = 'choose' | 'second' | 'done';

export interface PasswordMigrationProps {
  shell: Pick<Shell, 'finishMigration'>;
  vault: Pick<Vault, 'setScreenSecure' | 'setSecondPassword'>;
}

const total = 2;
// The native field draws both entries, the meter, the rules, its own message and the button.
const pairHeight = theme.size['field-pill'] * 2 + theme.size['button-lg'] + theme.space['12'] * 4;

/**
 * The first unlock after the update that replaces the PIN. The old PIN is already checked, so the
 * native field only asks for the new password, twice, on one page; then the second-password
 * question is asked. A refused entry is worded once by the field; only a failure to save is worded
 * here, in a toast that goes by itself. It cannot be skipped or closed, and both wallets see the
 * same steps, words and timing.
 */
export function PasswordMigration({ shell, vault }: PasswordMigrationProps) {
  useSecureScreen(vault);
  const [part, setPart] = useState<Part>('choose');
  const [problem, setProblem] = useState<'failed' | 'second' | null>(null);
  const [working, setWorking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const slow = useSlowOp({ running: working, attempt });
  const copy = migrationCopy;

  useEffect(() => {
    // The step has no way out: Back does nothing, so the old PIN is never left half replaced.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => {
      subscription.remove();
    };
  }, []);

  // The toast carries the error haptic itself.
  function refuse(kind: 'failed' | 'second') {
    setProblem(kind);
  }

  function onField(result: SecretOutcome) {
    switch (result.outcome) {
      case 'done':
        setProblem(null);
        haptic('success');
        setPart('second');
        return;
      case 'weak':
      case 'different_required':
      case 'mismatch':
        // The field words these under itself and rattles; saying them again here would be a second message.
        return;
      case 'cancelled':
      case 'failed':
      case 'locked_out':
      case 'unlocked':
      case 'wrong':
        // Anything else fails closed: the old PIN still works and the toast says so.
        refuse('failed');
    }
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
  const centred = part === 'done';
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
        ? { mark: <IconPlate icon="lock" />, markGap: theme.space['6'] + theme.space['1'] }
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
      {part === 'choose' ? (
        <VigilSecretField
          purpose="change"
          submitLabel="continue"
          repeat
          style={styles.field}
          onResult={onField}
          onSubmitting={(submitting) => {
            if (submitting) setProblem(null);
          }}
        />
      ) : null}
      <Toast
        visible={message !== null}
        kind="error"
        message={message ?? ''}
        onDismiss={() => {
          setProblem(null);
        }}
      />
    </StepLayout>
  );
}

const styles = StyleSheet.create({
  field: { height: pairHeight, width: '100%' },
});
