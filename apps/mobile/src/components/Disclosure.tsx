import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { reduceMotion } from '../motion/reduceMotion';
import { reducedMotionDuration, spring, theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';

export interface DisclosureProps {
  label: string;
  initiallyOpen?: boolean;
  children: ReactNode;
  testID?: string;
}

/**
 * The "Details" row every screen uses for technical data: a chevron that turns and content whose
 * height grows on `smooth`, as the kit's grid rows do. Fully closed content is not mounted, so a
 * screen reader never lands in it.
 */
export function Disclosure({
  label,
  initiallyOpen = false,
  children,
  testID = 'disclosure',
}: DisclosureProps) {
  const [open, setOpen] = useState(initiallyOpen);
  const [mounted, setMounted] = useState(initiallyOpen);
  const progress = useSharedValue(initiallyOpen ? 1 : 0);
  const measured = useSharedValue(0);
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: `${String(progress.value * 180)}deg` }],
  }));
  // Until the content has been measured, and once it is fully open, the box sizes itself so it can
  // never clip. The height is always stated: on Android a property dropped from an animated style
  // keeps its last value, which left the opened box one pixel high.
  const box = useAnimatedStyle(() => ({
    height: measured.value === 0 || progress.value >= 1 ? 'auto' : measured.value * progress.value,
    opacity: progress.value,
  }));

  function toggle() {
    haptic('selection');
    const next = !open;
    setOpen(next);
    if (next) setMounted(true);
    const finish = (finished?: boolean) => {
      'worklet';
      if (finished === true && !next) scheduleOnRN(setMounted, false);
    };
    progress.value = reduceMotion.value
      ? withTiming(next ? 1 : 0, { duration: reducedMotionDuration }, finish)
      : withSpring(next ? 1 : 0, spring('smooth'), finish);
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
      {mounted ? (
        <Animated.View style={[styles.clip, box]} testID={`${testID}-content`}>
          <View
            style={styles.body}
            onLayout={(event) => {
              measured.value = event.nativeEvent.layout.height;
            }}
          >
            {children}
          </View>
        </Animated.View>
      ) : null}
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
  clip: { overflow: 'hidden' },
  body: { paddingTop: theme.space['1'] },
});
