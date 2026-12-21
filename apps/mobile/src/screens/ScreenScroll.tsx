import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedScrollHandler } from 'react-native-reanimated';

import { clearanceAboveTabBar } from '../layout/metrics';
import { useLayout } from '../layout/useLayout';
import { theme } from '../theme';
import { useLargeTitle, useScreenScrollOffset } from './Screen';

export interface ScreenScrollProps extends Omit<
  ComponentProps<typeof Animated.ScrollView>,
  'children'
> {
  children?: ReactNode;
  /** Set on tab screens so the last row ends above the floating bar. */
  tabBarHeight?: number;
}

/**
 * The scroll view of a screen. It tells the shell how far it has scrolled, so a large title can
 * hand over to the bar title, and it pads its end so nothing hides under the tab bar or the
 * home indicator.
 */
export function ScreenScroll({
  tabBarHeight,
  contentContainerStyle,
  children,
  ...rest
}: ScreenScrollProps) {
  const offset = useScreenScrollOffset();
  const largeTitle = useLargeTitle();
  const { insets } = useLayout();
  const onScroll = useAnimatedScrollHandler((event) => {
    if (offset !== null) offset.value = event.contentOffset.y;
  });
  const end =
    tabBarHeight === undefined
      ? // The last row must clear the gesture bar, not touch it.
        insets.bottom + theme.space['4']
      : clearanceAboveTabBar(tabBarHeight, insets.bottom);
  return (
    <Animated.ScrollView
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
      onScroll={onScroll}
      scrollEventThrottle={16}
      contentContainerStyle={[styles.content, { paddingBottom: end }, contentContainerStyle]}
      {...rest}
    >
      {largeTitle}
      {children}
    </Animated.ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'] },
});
