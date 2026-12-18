import { Platform } from 'react-native';

import { AppText } from '../components/AppText';
import { RadioCard } from '../components/RadioCard';
import { Sheet } from '../components/Sheet';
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
      {autoLockChoices.map((choice) => (
        <RadioCard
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
      <AppText variant="subhead" color="secondary">
        {autoLockCopy.helper(Platform.OS === 'ios')}
      </AppText>
    </Sheet>
  );
}
