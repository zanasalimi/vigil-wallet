import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { VigilSecretField } from '../../modules/signer/secretField';
import { AppText } from '../components/AppText';
import { ProgressLine } from '../components/ProgressLine';
import { secretPairDifferentHeight } from '../components/secretFieldSizes';
import { useAsyncAction } from '../components/useAsyncAction';
import { useSlowOp } from '../components/useSlowOp';
import { componentCopy } from '../copy/components';
import { secondPasswordCopy } from '../copy/settings';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

export interface SecondPasswordCreateScreenProps {
  onBack: () => void;
  /** Called once the second password is sealed. */
  onSet: () => void;
}

/**
 * Picks the second password in the native pair field, which holds it and words every refusal.
 * Once the field has staged and confirmed it, the signer asks for the current password, a hold
 * and the person's presence before sealing it; this screen only waits and reports a failure.
 */
export function SecondPasswordCreateScreen({ onBack, onSet }: SecondPasswordCreateScreenProps) {
  const { vault, persona } = useWallet();
  useSecureScreen(vault);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { running, run } = useAsyncAction();
  const phase = useSlowOp({ running, attempt });

  function seal(): void {
    setFailed(false);
    void run(async () => {
      const result = await vault.setSecondPassword();
      if (result === 'set') {
        persona.set((data) => ({ ...data, duressSet: true }));
        onSet();
      } else if (result === 'failed') setFailed(true);
    });
  }

  return (
    <Screen title={secondPasswordCopy.title} onBack={onBack}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <AppText variant="sub" color="secondary" style={styles.body}>
          {secondPasswordCopy.create.body}
        </AppText>
        <View style={styles.field}>
          <VigilSecretField
            purpose="second"
            submitLabel="set"
            repeat
            different
            style={styles.native}
            onSubmitting={(submitting) => {
              if (submitting) setFailed(false);
            }}
            onResult={(result) => {
              if (result.outcome === 'done') seal();
            }}
          />
        </View>
        <ProgressLine
          phase={phase}
          words={secondPasswordCopy.working}
          stuckWords={secondPasswordCopy.stuck}
          actions={[
            {
              label: componentCopy.slowOp.keepWaiting,
              onPress: () => {
                setAttempt((value) => value + 1);
              },
            },
          ]}
          testID="second-password-slow"
        />
        {failed ? (
          <AppText
            variant="subhead"
            style={styles.error}
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
          >
            {secondPasswordCopy.failed}
          </AppText>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: theme.space['8'], paddingHorizontal: theme.space['screen-gutter'] },
  body: { marginHorizontal: theme.space['1'], marginTop: theme.space['0.5'] },
  field: { marginTop: theme.space['4'] },
  native: { height: secretPairDifferentHeight, width: '100%' },
  error: { color: theme.color.status.danger, marginTop: theme.space['2'] },
});
