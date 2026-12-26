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
  /** A number shown in a chip after the label, for example items waiting. Zero shows nothing. */
  count?: number;
  testID?: string;
}

export interface SegmentedControlProps<K extends string> {
  options: readonly SegmentedOption<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Names the group for screen readers, for example "Activity filter". */
  label: string;
  /** `dark` lifts the thumb to a grey plate, for a control that sits under a chart. */
  tone?: 'light' | 'dark';
  testID?: string;
}

/** A pill track whose thumb stretches to the chosen option; dragging across selects as it goes. */
export function SegmentedControl<K extends string>({
  options,
  value,
  onChange,
  label,
  tone = 'light',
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
        <Animated.View
          testID="segmented-indicator"
          style={[styles.indicator, tone === 'dark' ? styles.indicatorDark : null, indicator]}
        />
        {options.map((option) => {
          const selected = option.key === value;
          return (
            <Pressable
              key={option.key}
              testID={option.testID}
              accessibilityRole="tab"
              accessibilityLabel={
                option.count === undefined || option.count === 0
                  ? option.label
                  : `${option.label}, ${String(option.count)}`
              }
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
                  color: selected
                    ? tone === 'dark'
                      ? theme.color.text.primary
                      : theme.color.action['on-primary']
                    : theme.color.text.secondary,
                }}
              >
                {option.label}
              </AppText>
              {option.count === undefined || option.count === 0 ? null : (
                <View testID={`${option.testID ?? option.key}-count`} style={styles.chip}>
                  <AppText variant="caption" weight="600" style={styles.chipText}>
                    {String(option.count)}
                  </AppText>
                </View>
              )}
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
  indicatorDark: { backgroundColor: theme.color.background['surface-4'] },
  option: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    flexDirection: 'row',
    gap: theme.space['1.5'],
    minHeight: theme.size['button-sm'],
  },
  chip: {
    alignItems: 'center',
    backgroundColor: theme.color.status.warning,
    borderRadius: theme.radius.full,
    justifyContent: 'center',
    minWidth: theme.space['4.5'],
    paddingHorizontal: theme.space['1.5'],
  },
  chipText: { color: theme.color.action['on-primary'] },
});
