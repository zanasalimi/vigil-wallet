import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../components/AppText';
import { haptic } from '../components/haptics';
import { navBarMinInset, navIndicator } from '../components/metrics';
import { componentCopy } from '../copy/components';
import { clearanceAboveTabBar } from '../layout/metrics';
import { useLayout } from '../layout/useLayout';
import { reduceMotion } from '../motion/reduceMotion';
import { thumbSprings } from '../motion/physics';
import { reducedMotionDuration, theme } from '../theme';

export interface TabBarItem {
  key: string;
  label: string;
  testID?: string;
  focused: boolean;
  icon: ReactNode;
  /** Count shown on the tab; the spoken label includes it. */
  badge?: number;
}

export interface TabBarProps {
  items: readonly TabBarItem[];
  onSelect: (key: string) => void;
}

/** The pill sits this far below the top of the bar, centred on the icon. */
const pillTop = 12;
/** The icon starts this far down, so it is centred in the pill. */
const itemTop = 16;
const labelGap = 6;
/** The name slides up from this far below its place as it appears. */
const labelRise = 4;
/** The kit's ease-out for the name: fast start, soft landing. */
const labelEase = Easing.bezier(0.22, 1, 0.36, 1);
const labelFadeMs = 200;
const labelMoveMs = 300;

/** Room a scrolling screen must leave at its end so the last row clears the navigation bar. */
export function useTabBarClearance(): number {
  const { bottom } = useSafeAreaInsets();
  return clearanceAboveTabBar(theme.size['nav-bar'], Math.max(bottom, navBarMinInset));
}

function spokenLabel(item: TabBarItem, position: number, total: number): string {
  const badge =
    item.badge === undefined || item.badge <= 0
      ? ''
      : `, ${componentCopy.tabs.waiting(item.badge)}`;
  return `${componentCopy.tabs.position(item.label, position, total, item.focused)}${badge}`;
}

/** Only the open tab shows its name: it fades in and settles up 4 as the pill arrives. */
function TabLabel({ item }: { item: TabBarItem }) {
  const fade = useSharedValue(item.focused ? 1 : 0);
  const rise = useSharedValue(item.focused ? 1 : 0);
  useEffect(() => {
    const target = item.focused ? 1 : 0;
    if (reduceMotion.value) {
      fade.value = withTiming(target, { duration: reducedMotionDuration });
      rise.value = target;
      return;
    }
    fade.value = withTiming(target, { duration: labelFadeMs });
    rise.value = withTiming(target, { duration: labelMoveMs, easing: labelEase });
  }, [item.focused, fade, rise]);
  const style = useAnimatedStyle(() => ({
    opacity: fade.value,
    transform: [{ translateY: labelRise * (rise.value - 1) }],
  }));
  return (
    <Animated.View testID={`${item.testID ?? item.key}-label`} style={style}>
      <AppText
        variant="caption"
        weight={item.focused ? '600' : '500'}
        color={item.focused ? 'primary' : 'secondary'}
        importantForAccessibility="no"
      >
        {item.label}
      </AppText>
    </Animated.View>
  );
}

/**
 * Material's navigation bar: flat, full width, icons only until a tab is open. The pill behind the
 * open tab stretches: the edge it travels towards is stiff and arrives first, the far edge
 * catches up on a softer spring.
 */
export function TabBar({ items, onSelect }: TabBarProps) {
  const { bottom } = useSafeAreaInsets();
  const { side } = useLayout();
  const inset = Math.max(bottom, navBarMinInset);
  const [width, setWidth] = useState(0);
  const pad = theme.space['2'] + side;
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
    <View pointerEvents="box-none" style={styles.dock}>
      <View
        testID="tab-bar"
        accessibilityRole="tablist"
        onLayout={(event: LayoutChangeEvent) => {
          setWidth(event.nativeEvent.layout.width);
        }}
        style={[
          styles.bar,
          { height: theme.size['nav-bar'] + inset, paddingBottom: inset, paddingHorizontal: pad },
        ]}
      >
        <Animated.View testID="tab-thumb" style={[styles.thumb, thumb]}>
          <View testID="tab-pill" style={styles.pill} />
        </Animated.View>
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
            <TabLabel item={item} />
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
  dock: { bottom: 0, left: 0, position: 'absolute', right: 0 },
  bar: {
    backgroundColor: theme.color.background.navigation,
    flexDirection: 'row',
  },
  thumb: {
    alignItems: 'center',
    height: navIndicator.height,
    position: 'absolute',
    top: pillTop,
  },
  pill: {
    backgroundColor: theme.color.background.indicator,
    borderRadius: navIndicator.height / 2,
    height: navIndicator.height,
    width: navIndicator.width,
  },
  item: {
    alignItems: 'center',
    flex: 1,
    gap: labelGap,
    paddingTop: itemTop,
  },
});
