import { useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { useStretchThumb } from './useStretchThumb';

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

/** A pill track whose thumb stretches to the chosen option; dragging across selects as it goes. */
export function SegmentedControl<K extends string>({
  options,
  value,
  onChange,
  label,
  testID = 'segmented',
}: SegmentedControlProps<K>) {
  const [width, setWidth] = useState(0);
  const index = Math.max(
    0,
    options.findIndex((option) => option.key === value),
  );

  const select = (next: number) => {
    const option = options[next];
    if (option === undefined || option.key === value) return;
    haptic('selection');
    onChange(option.key);
  };
  const { style: indicator, pan } = useStretchThumb({
    index,
    count: options.length,
    width,
    offset: theme.space['1'],
    onSelect: select,
  });

  return (
    <GestureDetector gesture={pan}>
      <View
        testID={testID}
        accessibilityRole="tablist"
        accessibilityLabel={label}
        onLayout={(event: LayoutChangeEvent) => {
          setWidth(event.nativeEvent.layout.width - theme.space['1'] * 2);
        }}
        style={styles.track}
      >
        <Animated.View testID="segmented-indicator" style={[styles.indicator, indicator]} />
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
                if (!selected) select(options.indexOf(option));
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
    </GestureDetector>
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
