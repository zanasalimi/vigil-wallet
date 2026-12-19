import { BlurView } from 'expo-blur';
import { useId, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { AppText } from '../components/AppText';
import { haptic } from '../components/haptics';
import { useReducedMotion } from '../components/useReducedMotion';
import { useStretchThumb } from '../components/useStretchThumb';
import { spokenLabel, type TabBarProps } from './TabBar';
import { theme } from '../theme';

// The kit blurs what is behind the bar by 10; expo-blur's scale runs to 100 and 20 matches it by eye.
const blurIntensity = 20;
/** The black fade reaches full strength 62% of the way down, as in the kit. */
const fadeSolidAt = 0.62;
const badgeCap = 9;

/**
 * The kit's iOS tab bar: a frosted pill floating above the page with icons only. A lighter pill
 * slides behind the open tab, stretching towards the tab it travels to, and follows a finger
 * dragged across the bar. A soft glint on the rim is dropped under reduced motion.
 */
export function TabBarIos({ items, onSelect }: TabBarProps) {
  const { left, right } = useSafeAreaInsets();
  const fadeId = useId();
  const [width, setWidth] = useState(0);
  const gutter = theme.space['screen-gutter'] + Math.max(left, right);
  const pad = theme.space['1.25'];
  const index = Math.max(
    0,
    items.findIndex((item) => item.focused),
  );
  const reduced = useReducedMotion();
  // A finger across the bar opens each tab it crosses, with a tick for every one, as in the kit.
  const { style: thumb, pan } = useStretchThumb({
    index,
    count: items.length,
    width: width - pad * 2,
    offset: pad,
    onSelect: (next) => {
      const item = items[next];
      if (item === undefined || item.focused) return;
      haptic('selection');
      onSelect(item.key);
    },
  });
  const glintId = useId();

  return (
    <View pointerEvents="box-none" style={styles.dock}>
      <Svg
        pointerEvents="none"
        width="100%"
        height={theme.size['tab-fade'] + theme.size['tab-bar-offset']}
        style={styles.fade}
      >
        <Defs>
          <LinearGradient id={fadeId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={theme.color.background.canvas} stopOpacity={0} />
            <Stop offset={fadeSolidAt} stopColor={theme.color.background.canvas} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${fadeId})`} />
      </Svg>
      <View style={[styles.shadow, { left: gutter, right: gutter }]}>
        <GestureDetector gesture={pan}>
          <View
            testID="tab-bar"
            accessibilityRole="tablist"
            onLayout={(event: LayoutChangeEvent) => {
              setWidth(event.nativeEvent.layout.width);
            }}
            style={styles.bar}
          >
            <BlurView
              intensity={blurIntensity}
              tint="dark"
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
            <View style={[StyleSheet.absoluteFill, styles.fill]} pointerEvents="none" />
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
              </Pressable>
            ))}
            {reduced ? null : (
              <Svg
                testID="tab-glint"
                style={StyleSheet.absoluteFill}
                width="100%"
                height="100%"
                pointerEvents="none"
              >
                <Defs>
                  <RadialGradient id={`${glintId}a`} cx="0.12" cy="-0.2" rx="1.2" ry="0.9">
                    <Stop offset="0" stopColor={theme.color.text.primary} stopOpacity={0.2} />
                    <Stop offset="0.45" stopColor={theme.color.text.primary} stopOpacity={0} />
                  </RadialGradient>
                  <RadialGradient id={`${glintId}b`} cx="1" cy="1.3" rx="0.8" ry="0.7">
                    <Stop offset="0" stopColor={theme.color.text.primary} stopOpacity={0.1} />
                    <Stop offset="0.5" stopColor={theme.color.text.primary} stopOpacity={0} />
                  </RadialGradient>
                </Defs>
                <Rect width="100%" height="100%" fill={`url(#${glintId}a)`} />
                <Rect width="100%" height="100%" fill={`url(#${glintId}b)`} />
              </Svg>
            )}
            <View style={[StyleSheet.absoluteFill, styles.rim]} pointerEvents="none" />
          </View>
        </GestureDetector>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { bottom: 0, left: 0, position: 'absolute', right: 0 },
  fade: { bottom: 0, left: 0, position: 'absolute', right: 0 },
  shadow: {
    bottom: theme.size['tab-bar-offset'],
    position: 'absolute',
    borderRadius: theme.radius.full,
    shadowColor: theme.color.background.canvas,
    shadowOffset: { width: 0, height: theme.space['2.5'] },
    shadowOpacity: 0.42,
    shadowRadius: theme.space['4'],
  },
  bar: {
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    height: theme.size['tab-bar'],
    overflow: 'hidden',
    padding: theme.space['1.25'],
  },
  fill: { backgroundColor: theme.color.background['tab-bar'] },
  rim: {
    borderColor: theme.color.border.glass,
    borderRadius: theme.radius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  thumb: {
    backgroundColor: theme.color.background['tab-thumb'],
    borderRadius: theme.radius['tab-thumb'],
    bottom: theme.space['1.25'],
    position: 'absolute',
    top: theme.space['1.25'],
  },
  item: { alignItems: 'center', flex: 1, justifyContent: 'center' },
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
});
