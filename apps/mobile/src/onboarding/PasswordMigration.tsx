import { useEffect, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';

import { VigilSecretField, type SecretOutcome } from '../../modules/signer';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { HoldButton } from '../components/HoldButton';
import { IconPlate } from '../components/IconPlate';
import { ProgressLine } from '../components/ProgressLine';
import { secretPairDifferentHeight } from '../components/secretFieldSizes';
import { Banner } from '../components/Banner';
import { useSlowOp } from '../components/useSlowOp';
import { componentCopy } from '../copy/components';
import { migrationCopy } from '../copy/migration';
import type { Shell } from '../shell/controller';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import { Screen } from '../screens/Screen';
import { StepLayout } from './StepLayout';

type Part = 'choose' | 'second' | 'pick' | 'done';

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
    // The password step has no way out: Back does nothing, so the old PIN is never left half
    // replaced. The second password page is past that point, so Back returns to the question.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (part === 'pick') setPart('second');
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, [part]);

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

  // The field has staged and confirmed the second password; the signer now asks for the password
  // just chosen, a hold and the person's presence before it seals.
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

  function onSecondField(result: SecretOutcome) {
    if (result.outcome === 'done') void setSecond();
  }

  const stepNumber = part === 'second' ? 2 : 1;
  const stepLine = copy.step(stepNumber, total);
  const centred = part === 'done';
  const notice =
    problem === 'failed' ? copy.failed : problem === 'second' ? copy.secondFailed : null;

  if (part === 'pick') {
    return (
      <Screen
        title={copy.pickTitle}
        onBack={() => {
          setPart('second');
        }}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          testID="migration-pick"
          contentContainerStyle={styles.pick}
          keyboardShouldPersistTaps="handled"
        >
          <Announce message={copy.pickTitle} />
          {notice === null ? null : (
            <View style={styles.banner}>
              <Banner
                variant="danger"
                title={notice.title}
                message={notice.body}
                testID="migration-problem"
              />
            </View>
          )}
          <AppText variant="sub" color="secondary" style={styles.pickBody}>
            {copy.pickBody}
          </AppText>
          <View style={styles.pickField}>
            <VigilSecretField
              purpose="second"
              submitLabel="second"
              placeholder="second"
              repeat
              different
              style={styles.differentField}
              onResult={onSecondField}
              onSubmitting={(submitting) => {
                if (submitting) setProblem(null);
              }}
            />
          </View>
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
        </ScrollView>
      </Screen>
    );
  }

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
            <HoldButton
              label={copy.setSecond}
              verb={copy.holdVerb}
              testID="migration-set-second"
              onConfirm={() => {
                setPart('pick');
              }}
            />
            <Button
              label={copy.skip}
              variant="ghost"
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
      {notice !== null ? (
        <Banner
          variant="danger"
          title={notice.title}
          message={notice.body}
          testID="migration-problem"
        />
      ) : null}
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
    </StepLayout>
  );
}

const styles = StyleSheet.create({
  field: { height: pairHeight, width: '100%' },
  differentField: { height: secretPairDifferentHeight, width: '100%' },
  pick: { paddingBottom: theme.space['8'], paddingHorizontal: theme.space['screen-gutter'] },
  banner: { marginBottom: theme.space['3'] },
  pickBody: { marginHorizontal: theme.space['1'], marginTop: theme.space['0.5'] },
  pickField: { marginTop: theme.space['4'] },
});
