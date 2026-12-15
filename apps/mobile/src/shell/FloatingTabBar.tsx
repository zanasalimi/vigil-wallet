import { useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../components/AppText';
import { haptic } from '../components/haptics';
import { componentCopy } from '../copy/components';
import { useLayout } from '../layout/useLayout';
import { clearanceAboveTabBar, maxContentWidth } from '../layout/metrics';
import { reduceMotion } from '../motion/reduceMotion';
import { thumbSprings } from '../motion/physics';
import { theme } from '../theme';

export interface TabBarItem {
  key: string;
  label: string;
  testID?: string;
  focused: boolean;
  icon: ReactNode;
  /** Count shown on the tab; the spoken label includes it. */
  badge?: number;
}

export interface FloatingTabBarProps {
  items: readonly TabBarItem[];
  onSelect: (key: string) => void;
}

// The bar floats above the content with this much room under it, plus the system inset.
const floatGap = theme.space['2'];

/** Room a scrolling screen must leave at its end so the last row clears the floating bar. */
export function useTabBarClearance(): number {
  const { bottom } = useSafeAreaInsets();
  return clearanceAboveTabBar(theme.size['tab-bar'], Math.max(bottom, floatGap));
}

function spokenLabel(item: TabBarItem, position: number, total: number): string {
  const badge =
    item.badge === undefined || item.badge <= 0
      ? ''
      : `, ${componentCopy.tabs.waiting(item.badge)}`;
  return `${componentCopy.tabs.position(item.label, position, total, item.focused)}${badge}`;
}

/**
 * A pill that floats above the content. The lit tab's thumb stretches: the edge it travels towards
 * is stiff and arrives first, the far edge catches up on a softer spring.
 */
export function FloatingTabBar({ items, onSelect }: FloatingTabBarProps) {
  const { insets, side, column } = useLayout();
  const [width, setWidth] = useState(0);
  const pad = theme.space['1.5'];
  const inner = width - pad * 2;
  const segment = inner / Math.max(items.length, 1);
  const index = Math.max(
    0,
    items.findIndex((item) => item.focused),
  );
  const previous = useRef(index);
  const movingRight = index >= previous.current;
  previous.current = index;

  const thumb = useAnimatedStyle(() => {
    const target = { left: pad + index * segment, right: pad + (index + 1) * segment };
    if (reduceMotion.value) return { left: target.left, width: target.right - target.left };
    const springs = thumbSprings(movingRight);
    const left = withSpring(target.left, springs.left);
    const right = withSpring(target.right, springs.right);
    return { left, width: right - left };
  });

  return (
    <View
      pointerEvents="box-none"
      style={[styles.dock, { bottom: Math.max(insets.bottom, floatGap), left: side, right: side }]}
    >
      <View
        testID="tab-bar"
        accessibilityRole="tablist"
        onLayout={(event: LayoutChangeEvent) => {
          setWidth(event.nativeEvent.layout.width);
        }}
        style={[styles.bar, { maxWidth: Math.min(column, maxContentWidth('screen')) }]}
      >
        <Animated.View testID="tab-thumb" style={[styles.thumb, thumb]} />
        {items.map((item, position) => (
          <Pressable
            key={item.key}
            testID={item.testID}
            accessibilityRole="tab"
            accessibilityLabel={spokenLabel(item, position + 1, items.length)}
            accessibilityState={{ selected: item.focused }}
            onPress={() => {
              if (!item.focused) haptic('selection');
              onSelect(item.key);
            }}
            style={styles.item}
          >
            <View>
              {item.icon}
              {item.badge === undefined || item.badge <= 0 ? null : (
                <View style={styles.badge} testID={`${item.testID ?? item.key}-badge`}>
                  <AppText variant="caption" weight="600" style={styles.badgeText}>
                    {item.badge > badgeCap ? `${String(badgeCap)}+` : String(item.badge)}
                  </AppText>
                </View>
              )}
            </View>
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

const badgeCap = 9;

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    backgroundColor: theme.color.status.warning,
    borderRadius: theme.radius.full,
    minWidth: theme.space['4'],
    paddingHorizontal: theme.space['1'],
    position: 'absolute',
    right: -theme.space['2'],
    top: -theme.space['1'],
  },
  badgeText: { color: theme.color.text.inverse },
  dock: { alignItems: 'center', position: 'absolute' },
  bar: {
    alignSelf: 'stretch',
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
