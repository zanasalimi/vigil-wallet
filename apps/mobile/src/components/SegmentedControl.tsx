import { useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { settle } from './motion';
import { useReducedMotion } from './useReducedMotion';

export interface SegmentedOption<K extends string> {
  key: K;
  label: string;
  testID?: string;
}

export interface SegmentedControlProps<K extends string> {
  options: readonly SegmentedOption<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Names the group for screen readers, for example "Activity filter". */
  label: string;
  testID?: string;
}

/** A pill track whose indicator slides to the chosen option on the `smooth` spring. */
export function SegmentedControl<K extends string>({
  options,
  value,
  onChange,
  label,
  testID = 'segmented',
}: SegmentedControlProps<K>) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const index = Math.max(
    0,
    options.findIndex((option) => option.key === value),
  );
  const segment = width / Math.max(options.length, 1);

  const indicator = useAnimatedStyle(() => ({
    transform: [{ translateX: settle(index * segment, 'smooth', reduced) }],
  }));

  return (
    <View
      testID={testID}
      accessibilityRole="tablist"
      accessibilityLabel={label}
      onLayout={(event: LayoutChangeEvent) => {
        setWidth(event.nativeEvent.layout.width - theme.space['1'] * 2);
      }}
      style={styles.track}
    >
      <Animated.View
        testID="segmented-indicator"
        style={[styles.indicator, { width: segment }, indicator]}
      />
      {options.map((option) => {
        const selected = option.key === value;
        return (
          <Pressable
            key={option.key}
            testID={option.testID}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            onPress={() => {
              if (selected) return;
              haptic('selection');
              onChange(option.key);
            }}
            style={styles.option}
          >
            <AppText
              variant="subhead"
              weight="600"
              style={{
                color: selected ? theme.color.action['on-primary'] : theme.color.text.secondary,
              }}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    padding: theme.space['1'],
  },
  indicator: {
    backgroundColor: theme.color.action.primary,
    borderRadius: theme.radius.full,
    bottom: theme.space['1'],
    left: theme.space['1'],
    position: 'absolute',
    top: theme.space['1'],
  },
  option: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    minHeight: theme.size['button-sm'],
  },
});
