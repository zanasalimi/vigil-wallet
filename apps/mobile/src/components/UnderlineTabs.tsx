import { useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { minTouchTarget, underlineBarHeight } from './metrics';
import { useStretchThumb } from './useStretchThumb';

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

/** Full-width tabs over a hairline. The bar under the chosen tab stretches like the thumb of a segmented control. */
export function UnderlineTabs<K extends string>({
  tabs,
  value,
  onChange,
  label,
  testID = 'underline-tabs',
}: UnderlineTabsProps<K>) {
  const [width, setWidth] = useState(0);
  const index = Math.max(
    0,
    tabs.findIndex((tab) => tab.key === value),
  );

  const select = (next: number) => {
    const tab = tabs[next];
    if (tab === undefined || tab.key === value) return;
    haptic('selection');
    onChange(tab.key);
  };
  const { style: bar, pan } = useStretchThumb({
    index,
    count: tabs.length,
    width,
    offset: 0,
    onSelect: select,
  });

  return (
    <GestureDetector gesture={pan}>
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
                if (!selected) select(tabs.indexOf(tab));
              }}
              style={styles.tab}
            >
              <AppText variant="body" weight="600" color={selected ? 'primary' : 'tertiary'}>
                {tab.label}
              </AppText>
            </Pressable>
          );
        })}
        <Animated.View testID="underline-bar" style={[styles.bar, bar]} />
      </View>
    </GestureDetector>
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
    height: underlineBarHeight,
    position: 'absolute',
  },
});
