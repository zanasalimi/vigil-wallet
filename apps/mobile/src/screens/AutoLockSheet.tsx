import { Platform, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { RadioCard } from '../components/RadioCard';
import { Sheet } from '../components/Sheet';
import { theme } from '../theme';
import { autoLockCopy } from '../copy/settings';
import { autoLockChoices, type AutoLock } from '../wallet/settings';

/** The choice the sheet marks as the default for a phone nobody has configured. */
const recommended: AutoLock = '1m';

export interface AutoLockSheetProps {
  visible: boolean;
  value: AutoLock;
  onChange: (choice: AutoLock) => void;
  onDismiss: () => void;
  /** Holds every choice still, for example while the setting is being written. */
  disabled?: boolean;
}

export function AutoLockSheet({
  visible,
  value,
  onChange,
  onDismiss,
  disabled = false,
}: AutoLockSheetProps) {
  return (
    <Sheet
      visible={visible}
      title={autoLockCopy.title}
      onDismiss={onDismiss}
      testID="auto-lock-sheet"
    >
      <View testID="auto-lock-list" style={styles.list}>
        {autoLockChoices.map((choice) => (
          <RadioCard
            variant="compact"
            key={choice}
            title={autoLockCopy.choices[choice]}
            {...(choice === recommended ? { tag: autoLockCopy.recommended } : {})}
            selected={choice === value}
            state={disabled ? 'disabled' : 'default'}
            onSelect={() => {
              onChange(choice);
            }}
            testID={`auto-lock-${choice}`}
          />
        ))}
      </View>
      <AppText variant="subhead" color="secondary" style={styles.helper}>
        {autoLockCopy.helper(Platform.OS === 'ios')}
      </AppText>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // The kit's 8 point gap between rows, a little air under the header, and the note tucked
  // under the list rather than a full sheet gap away.
  list: { gap: theme.space['2'], paddingTop: theme.space['1.5'] },
  helper: { marginHorizontal: theme.space['0.5'], marginTop: -theme.space['2'] },
});
