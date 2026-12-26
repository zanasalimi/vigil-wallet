import { useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../components/AppText';
import { haptic } from '../components/haptics';
import { navBarInset, navIndicator } from '../components/metrics';
import { useStretchStyle } from '../components/useStretchThumb';
import { componentCopy } from '../copy/components';
import { clearanceAboveTabBar } from '../layout/metrics';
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

export interface TabBarProps {
  items: readonly TabBarItem[];
  onSelect: (key: string) => void;
}

/** The pill sits this far below the top of the bar, centred on the icon. */
const pillTop = 12;
/** The icon starts this far down, so it is centred in the pill. */
const itemTop = 16;
const labelGap = 6;
/** Past this the names would outgrow a quarter of the bar; the icons carry the rest. */
const labelMaxScale = 1.2;

/** Room a scrolling screen must leave at its end so the last row clears the navigation bar. */
export function useTabBarClearance(): number {
  const { bottom } = useSafeAreaInsets();
  // The iOS bar floats above the screen edge instead of sitting on it.
  if (Platform.OS === 'ios') {
    return clearanceAboveTabBar(theme.size['tab-bar'] + theme.size['tab-bar-offset'], 0);
  }
  return clearanceAboveTabBar(theme.size['nav-bar'], navBarInset(bottom));
}

export function spokenLabel(item: TabBarItem, position: number, total: number): string {
  const badge =
    item.badge === undefined || item.badge <= 0
      ? ''
      : `, ${componentCopy.tabs.waiting(item.badge)}`;
  return `${componentCopy.tabs.position(item.label, position, total, item.focused)}${badge}`;
}

/** Every tab shows its name, as the kit does; the open one is in the stronger weight and colour. */
function TabLabel({ item }: { item: TabBarItem }) {
  return (
    <View testID={`${item.testID ?? item.key}-label`} style={styles.label}>
      <AppText
        variant="caption"
        weight={item.focused ? '600' : '500'}
        color={item.focused ? 'primary' : 'secondary'}
        numberOfLines={1}
        maxFontSizeMultiplier={labelMaxScale}
        importantForAccessibility="no"
      >
        {item.label}
      </AppText>
    </View>
  );
}

/**
 * Material's navigation bar: flat, full width, a name under every icon. The pill behind the
 * open tab stretches: the edge it travels towards is stiff and arrives first, the far edge
 * catches up on a softer spring.
 */
export function TabBar({ items, onSelect }: TabBarProps) {
  const { bottom, left, right } = useSafeAreaInsets();
  const inset = navBarInset(bottom);
  const [width, setWidth] = useState(0);
  // The kit pads the bar by 8; only a cutout on a side adds to that, not the page gutter.
  const pad = theme.space['2'] + Math.max(left, right);
  const index = Math.max(
    0,
    items.findIndex((item) => item.focused),
  );
  const thumb = useStretchStyle({
    index,
    count: items.length,
    width: width - pad * 2,
    offset: pad,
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
  label: { alignSelf: 'stretch', alignItems: 'center', paddingHorizontal: theme.space['0.5'] },
  item: {
    alignItems: 'center',
    flex: 1,
    gap: labelGap,
    paddingTop: itemTop,
  },
});
