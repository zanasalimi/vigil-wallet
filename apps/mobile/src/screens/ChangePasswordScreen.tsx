import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { VigilSecretField } from '../../modules/signer/secretField';
import { AppText } from '../components/AppText';
import { secretReplaceHeight } from '../components/secretFieldSizes';
import { Toast } from '../components/Toast';
import { changePasswordCopy } from '../copy/settings';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

/**
 * Changing the password happens in one native field: the current password, then the new one twice.
 * The field words every refusal under the entry it belongs to; this screen frames it and reports
 * only that the signer could not finish, or that the password changed.
 */
export function ChangePasswordScreen({ onBack }: { onBack: () => void }) {
  const { vault } = useWallet();
  useSecureScreen(vault);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  // A new key starts the form empty again once a change went through, as the kit does.
  const [round, setRound] = useState(0);

  return (
    <Screen title={changePasswordCopy.title} onBack={onBack}>
      <ScrollView
        testID="change-password-scroll"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <AppText variant="sub" color="secondary" style={styles.body}>
          {changePasswordCopy.body}
        </AppText>
        <View style={styles.field}>
          <VigilSecretField
            key={round}
            purpose="replace"
            submitLabel="change"
            style={styles.native}
            onSubmitting={(submitting) => {
              if (submitting) setFailed(false);
            }}
            onResult={(result) => {
              if (result.outcome === 'done') {
                setFailed(false);
                setSaved(true);
                setRound((value) => value + 1);
              } else if (result.outcome === 'failed') setFailed(true);
            }}
          />
        </View>
        {failed ? (
          <AppText
            variant="subhead"
            style={styles.error}
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
          >
            {changePasswordCopy.failed}
          </AppText>
        ) : null}
      </ScrollView>
      <Toast
        visible={saved}
        message={changePasswordCopy.saved}
        onDismiss={() => {
          setSaved(false);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: theme.space['8'], paddingHorizontal: theme.space['screen-gutter'] },
  body: { marginHorizontal: theme.space['1'], marginTop: theme.space['0.5'] },
  field: { marginTop: theme.space['4'] },
  native: { height: secretReplaceHeight, width: '100%' },
  error: { color: theme.color.status.danger, marginTop: theme.space['2'] },
});
