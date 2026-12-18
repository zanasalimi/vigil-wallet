import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { TextField } from '../../components/TextField';
import { addWalletCopy } from '../../copy/addWallet';
import { theme } from '../../theme';
import { nameFailureMessage } from '../addWallet';
import type { WalletNameState } from '../useWalletName';

export interface NameFieldProps {
  value: string;
  onChangeText: (text: string) => void;
  check: WalletNameState;
  /** A refusal from the last submit, shown until the person edits the name. */
  submitError: string | null;
  onSubmit: () => void;
  testID?: string;
}

/** The error to show: the signer's answer to the typed name, or what the last submit said. */
export function nameProblem(
  check: WalletNameState,
  typed: string,
  submitError: string | null,
): string | null {
  if (submitError !== null) return submitError;
  if (check.status === 'refused') return nameFailureMessage(check.failure, typed.trim());
  if (check.status === 'unavailable') {
    return check.failure === 'unreadable' ? addWalletCopy.unreadable : addWalletCopy.failed;
  }
  return null;
}

/** One name field with its always-visible helper. The signer counts characters, so the field never cuts typing short. */
export function NameField({
  value,
  onChangeText,
  check,
  submitError,
  onSubmit,
  testID = 'wallet-name',
}: NameFieldProps) {
  const problem = nameProblem(check, value, submitError);
  return (
    <View style={styles.field}>
      <TextField
        label={addWalletCopy.name.label}
        value={value}
        onChangeText={onChangeText}
        autoCapitalize="words"
        autoCorrect={false}
        selectTextOnFocus
        returnKeyType="done"
        onSubmitEditing={onSubmit}
        {...(problem === null ? {} : { error: problem })}
        testID={testID}
      />
      <AppText variant="footnote" color="tertiary" testID={`${testID}-helper`}>
        {addWalletCopy.name.helper}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({ field: { gap: theme.space['2'] } });
