import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedScrollHandler } from 'react-native-reanimated';

import { clearanceAboveTabBar } from '../layout/metrics';
import { useLayout } from '../layout/useLayout';
import { theme } from '../theme';
import { useScreenScrollOffset } from './Screen';

export type ScreenListProps<T> = Omit<ComponentProps<typeof Animated.FlatList<T>>, 'onScroll'> & {
  /** Set on tab screens so the last row ends above the floating bar. */
  tabBarHeight?: number;
};

/**
 * The list counterpart of `ScreenScroll`: rows are drawn as they come into view, and the scroll
 * offset reaches the shell so a large title can hand over to the bar title.
 */
export function ScreenList<T>({
  tabBarHeight,
  contentContainerStyle,
  ...rest
}: ScreenListProps<T>) {
  const offset = useScreenScrollOffset();
  const { insets } = useLayout();
  const onScroll = useAnimatedScrollHandler((event) => {
    if (offset !== null) offset.value = event.contentOffset.y;
  });
  const end =
    tabBarHeight === undefined
      ? Math.max(insets.bottom, theme.space['4'])
      : clearanceAboveTabBar(tabBarHeight, insets.bottom);
  return (
    <Animated.FlatList<T>
      onScroll={onScroll}
      scrollEventThrottle={16}
      contentContainerStyle={[styles.content, { paddingBottom: end }, contentContainerStyle]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'] },
});
