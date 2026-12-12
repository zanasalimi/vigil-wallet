import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../components/AppText';
import { haptic } from '../components/haptics';
import { settle } from '../components/motion';
import { useReducedMotion } from '../components/useReducedMotion';
import { theme } from '../theme';

export interface TabBarItem {
  key: string;
  label: string;
  testID?: string;
  focused: boolean;
  icon: ReactNode;
}

export interface FloatingTabBarProps {
  items: readonly TabBarItem[];
  onSelect: (key: string) => void;
}

// The bar floats above the content with this much room under it, plus the system inset.
const floatGap = theme.space['2.5'];

/** Room a scrolling screen must leave at its end so the last row clears the floating bar. */
export function useTabBarClearance(): number {
  const { bottom } = useSafeAreaInsets();
  return theme.size['tab-bar'] + bottom + floatGap + theme.space['6'];
}

/** A pill that floats above the content. The lit tab's thumb slides on the `smooth` spring. */
export function FloatingTabBar({ items, onSelect }: FloatingTabBarProps) {
  const { bottom } = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const inner = width - theme.space['1.5'] * 2;
  const segment = inner / Math.max(items.length, 1);
  const index = Math.max(
    0,
    items.findIndex((item) => item.focused),
  );

  const thumb = useAnimatedStyle(() => ({
    transform: [{ translateX: settle(index * segment, 'smooth', reduced) }],
  }));

  return (
    <View pointerEvents="box-none" style={[styles.dock, { bottom: bottom + floatGap }]}>
      <View
        testID="tab-bar"
        accessibilityRole="tablist"
        onLayout={(event: LayoutChangeEvent) => {
          setWidth(event.nativeEvent.layout.width);
        }}
        style={styles.bar}
      >
        <Animated.View testID="tab-thumb" style={[styles.thumb, { width: segment }, thumb]} />
        {items.map((item) => (
          <Pressable
            key={item.key}
            testID={item.testID}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: item.focused }}
            onPress={() => {
              if (!item.focused) haptic('selection');
              onSelect(item.key);
            }}
            style={styles.item}
          >
            {item.icon}
            <AppText
              variant="caption"
              weight="600"
              color={item.focused ? 'primary' : 'secondary'}
              importantForAccessibility="no"
            >
              {item.label}
            </AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    left: theme.space['screen-gutter'],
    position: 'absolute',
    right: theme.space['screen-gutter'],
  },
  bar: {
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    minHeight: theme.size['tab-bar'],
    padding: theme.space['1.5'],
  },
  thumb: {
    backgroundColor: theme.color.background['surface-4'],
    borderRadius: theme.radius.full,
    bottom: theme.space['1.5'],
    left: theme.space['1.5'],
    position: 'absolute',
    top: theme.space['1.5'],
  },
  item: {
    alignItems: 'center',
    flex: 1,
    gap: theme.space['0.5'],
    justifyContent: 'center',
  },
});
