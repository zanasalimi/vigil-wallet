import { useRef } from 'react';
import { type HostInstance, View } from 'react-native';

import { useFocusOnChange } from './a11y';
import { AppText, type AppTextProps } from './AppText';

/**
 * A heading that takes screen reader focus when it appears or its text changes, so a new
 * step starts reading from its title instead of from wherever focus was on the old one.
 */
export function FocusedHeading({ children, ...text }: AppTextProps) {
  const ref = useRef<HostInstance>(null);
  useFocusOnChange(ref, children);
  return (
    <View ref={ref} accessible accessibilityRole="header">
      <AppText {...text}>{children}</AppText>
    </View>
  );
}
