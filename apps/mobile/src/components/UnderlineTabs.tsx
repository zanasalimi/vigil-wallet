import { useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { minTouchTarget } from './metrics';
import { settle } from './motion';
import { useReducedMotion } from './useReducedMotion';

export interface UnderlineTab<K extends string> {
  key: K;
  label: string;
  testID?: string;
}

export interface UnderlineTabsProps<K extends string> {
  tabs: readonly UnderlineTab<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Names the group for screen readers, for example "Home view". */
  label: string;
  testID?: string;
}

/** Full-width tabs over a hairline. The bar under the chosen tab slides on the `smooth` spring. */
export function UnderlineTabs<K extends string>({
  tabs,
  value,
  onChange,
  label,
  testID = 'underline-tabs',
}: UnderlineTabsProps<K>) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const index = Math.max(
    0,
    tabs.findIndex((tab) => tab.key === value),
  );
  const segment = width / Math.max(tabs.length, 1);

  const bar = useAnimatedStyle(() => ({
    transform: [{ translateX: settle(index * segment, 'smooth', reduced) }],
  }));

  return (
    <View
      testID={testID}
      accessibilityRole="tablist"
      accessibilityLabel={label}
      onLayout={(event: LayoutChangeEvent) => {
        setWidth(event.nativeEvent.layout.width);
      }}
      style={styles.track}
    >
      {tabs.map((tab) => {
        const selected = tab.key === value;
        return (
          <Pressable
            key={tab.key}
            testID={tab.testID}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected }}
            onPress={() => {
              if (selected) return;
              haptic('selection');
              onChange(tab.key);
            }}
            style={styles.tab}
          >
            <AppText variant="headline" color={selected ? 'primary' : 'secondary'}>
              {tab.label}
            </AppText>
          </Pressable>
        );
      })}
      <Animated.View testID="underline-bar" style={[styles.bar, { width: segment }, bar]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    borderBottomColor: theme.color.border.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
  },
  tab: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    minHeight: minTouchTarget(),
  },
  bar: {
    backgroundColor: theme.color.action.primary,
    borderRadius: theme.radius.full,
    bottom: 0,
    height: theme.space['0.5'] + StyleSheet.hairlineWidth,
    left: 0,
    position: 'absolute',
  },
});
