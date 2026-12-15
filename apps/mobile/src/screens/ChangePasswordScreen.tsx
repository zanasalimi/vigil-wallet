import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { VigilSecretField, type SecretOutcome } from '../../modules/signer/secretField';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { secretFieldHeight } from '../components/metrics';
import { StatusCard } from '../components/StatusCard';
import { Toast } from '../components/Toast';
import { changePasswordCopy } from '../copy/settings';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

type Failure = Exclude<SecretOutcome['outcome'], 'unlocked' | 'done' | 'cancelled'>;

const failureText: Readonly<Record<Failure, string>> = {
  wrong: changePasswordCopy.wrong,
  different_required: changePasswordCopy.different,
  // A weak password and one that clashes read the same, so the screen never says which rule it broke.
  weak: changePasswordCopy.different,
  mismatch: changePasswordCopy.mismatch,
  locked_out: changePasswordCopy.lockedOut,
  failed: changePasswordCopy.failed,
};

/** The password change happens in the native field; this screen only frames it and says the outcome. */
export function ChangePasswordScreen({ onBack }: { onBack: () => void }) {
  const { vault } = useWallet();
  useSecureScreen(vault);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  return (
    <Screen title={changePasswordCopy.title} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {done ? (
          <>
            <StatusCard
              icon="check"
              tone="ok"
              title={changePasswordCopy.saved}
              subtitle={changePasswordCopy.doneBody}
            />
            <Button label={changePasswordCopy.done} onPress={onBack} />
          </>
        ) : (
          <>
            <AppText color="secondary">{changePasswordCopy.body}</AppText>
            <VigilSecretField
              purpose="change"
              submitLabel="done"
              style={{ height: secretFieldHeight }}
              onState={() => {
                setError(null);
              }}
              onResult={(result) => {
                if (result.outcome === 'done') {
                  setError(null);
                  setDone(true);
                } else if (result.outcome === 'cancelled') onBack();
                else if (result.outcome !== 'unlocked') setError(failureText[result.outcome]);
              }}
            />
            {error === null ? null : (
              <AppText
                variant="subhead"
                style={styles.error}
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
              >
                {error}
              </AppText>
            )}
          </>
        )}
      </ScrollView>
      <Toast visible={done} message={changePasswordCopy.saved} onDismiss={() => undefined} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'], gap: theme.space['4'] },
  error: { color: theme.color.status.danger },
});
