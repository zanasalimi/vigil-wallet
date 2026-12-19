import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { FieldButton, TextField } from '../../components/TextField';
import { scanCopy } from '../../copy/scan';
import { theme } from '../../theme';
import { Screen } from '../Screen';

/** Empty or untouched, usable, or something Vigil cannot read. */
export type PasteState = 'idle' | 'ready' | 'invalid';

export interface PasteCodeScreenProps {
  value: string;
  state: PasteState;
  /** Replaces the generic line when the text is a code with a specific problem. */
  message?: string;
  onChangeText: (text: string) => void;
  onPaste: () => void;
  onContinue: () => void;
  onBack: () => void;
}

/** The scanner's fallback: an address, a payment link or a WalletConnect code, typed or pasted. */
export function PasteCodeScreen({
  value,
  state,
  message,
  onChangeText,
  onPaste,
  onContinue,
  onBack,
}: PasteCodeScreenProps) {
  const invalid = state === 'invalid';
  return (
    <Screen
      title={scanCopy.pasteScreen.title}
      onBack={onBack}
      padded
      footer={
        <Button
          label={scanCopy.pasteScreen.action}
          variant="primary"
          size="lg"
          state={state === 'ready' ? 'default' : 'disabled'}
          onPress={onContinue}
          testID="paste-continue"
        />
      }
    >
      <AppText variant="sub" color="secondary" style={styles.sub} testID="paste-sub">
        {scanCopy.pasteScreen.sub}
      </AppText>
      <TextField
        label={scanCopy.pasteScreen.label}
        placeholder={scanCopy.pasteScreen.placeholder}
        value={value}
        onChangeText={onChangeText}
        autoCapitalize="none"
        autoCorrect={false}
        icon="search"
        trailing={
          <FieldButton icon="clipboard" label={scanCopy.pasteScreen.field} onPress={onPaste} />
        }
        testID="paste-input"
      />
      {invalid ? (
        <View style={styles.meta} accessibilityLiveRegion="polite" testID="paste-meta">
          <Icon name="alert" size={theme.size['icon-sm']} color={theme.color.status.danger} />
          <AppText variant="footnote" style={styles.danger}>
            {message ?? scanCopy.pasteScreen.invalid}
          </AppText>
        </View>
      ) : (
        <View style={styles.meta} testID="paste-meta">
          <AppText variant="footnote" color="tertiary">
            {scanCopy.pasteScreen.idle}
          </AppText>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  // The kit insets the line 4 and sets it 2 under the bar.
  sub: {
    marginBottom: theme.space['4'],
    marginHorizontal: theme.space['1'],
    marginTop: theme.space['0.5'],
  },
  // The kit reserves a field-high slot for the line, centred, so it sits 26 under the field.
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['2'],
    minHeight: theme.size['field-min'],
    paddingHorizontal: theme.space['1.5'],
  },
  danger: { color: theme.color.status.danger },
});
