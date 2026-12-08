import { Pressable, StyleSheet } from 'react-native';

import { theme } from '../theme';
import { Icon, type IconName } from './Icon';
import { minTouchTarget } from './metrics';

export interface IconButtonProps {
  icon: IconName;
  /** Required: an icon alone has no name for a screen reader. */
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}

export function IconButton({
  icon,
  label,
  onPress,
  disabled = false,
  testID = 'icon-button',
}: IconButtonProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: pressed
            ? theme.color.background['surface-3']
            : theme.color.background['surface-1'],
          opacity: disabled ? theme.opacity.disabled : 1,
        },
      ]}
    >
      <Icon name={icon} color={theme.color.text.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    borderRadius: theme.radius.full,
    height: minTouchTarget(),
    justifyContent: 'center',
    width: minTouchTarget(),
  },
});
