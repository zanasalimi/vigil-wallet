import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { settle } from './motion';

export interface DisclosureProps {
  label: string;
  initiallyOpen?: boolean;
  children: ReactNode;
  testID?: string;
}

/**
 * The "Details" row every screen uses for technical data: a chevron that turns and content that
 * grows on `smooth`. Closed content is not mounted, so a screen reader never lands in it.
 */
export function Disclosure({
  label,
  initiallyOpen = false,
  children,
  testID = 'disclosure',
}: DisclosureProps) {
  const [open, setOpen] = useState(initiallyOpen);
  const turn = useSharedValue(initiallyOpen ? 1 : 0);
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: `${String(turn.value * 180)}deg` }],
  }));

  function toggle() {
    haptic('selection');
    turn.value = settle(open ? 0 : 1, 'smooth');
    setOpen(!open);
  }

  return (
    <View testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={toggle}
        style={styles.toggle}
      >
        <AppText variant="subhead" color="secondary" weight="600">
          {label}
        </AppText>
        <Animated.View style={chevron}>
          <Icon name="chevD" size={theme.size['icon-sm']} color={theme.color.text.secondary} />
        </Animated.View>
      </Pressable>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: theme.space['1'],
    minHeight: theme.size['touch-min-ios'],
    paddingHorizontal: theme.space['1'],
  },
  body: { paddingTop: theme.space['1'] },
});
