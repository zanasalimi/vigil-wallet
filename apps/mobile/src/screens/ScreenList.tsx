import { useCallback, useState, type ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { PullToRefresh } from '../components/PullToRefresh';
import { clearanceAboveTabBar } from '../layout/metrics';
import { useLayout } from '../layout/useLayout';
import { theme } from '../theme';
import { useLargeTitle, useScreenScrollOffset } from './Screen';

export type ScreenListProps<T> = Omit<ComponentProps<typeof Animated.FlatList<T>>, 'onScroll'> & {
  /** Set on tab screens so the last row ends above the floating bar. */
  tabBarHeight?: number;
  /** With this, pulling the list down at its top refreshes it, as on Home. */
  onRefresh?: () => void;
  refreshing?: boolean;
};

/**
 * The list counterpart of `ScreenScroll`: rows are drawn as they come into view, and the scroll
 * offset reaches the shell so a large title can hand over to the bar title.
 */
export function ScreenList<T>({
  tabBarHeight,
  contentContainerStyle,
  onRefresh,
  refreshing = false,
  ListHeaderComponent,
  ...rest
}: ScreenListProps<T>) {
  const largeTitle = useLargeTitle();
  const [atTop, setAtTop] = useState(true);
  const atTopNow = useSharedValue(true);
  const reportTop = useCallback((value: boolean) => {
    setAtTop(value);
  }, []);
  const offset = useScreenScrollOffset();
  const { insets } = useLayout();
  const onScroll = useAnimatedScrollHandler((event) => {
    if (offset !== null) offset.value = event.contentOffset.y;
    const top = event.contentOffset.y <= 0;
    if (top !== atTopNow.value) {
      atTopNow.value = top;
      scheduleOnRN(reportTop, top);
    }
  });
  const end =
    tabBarHeight === undefined
      ? // The last row must clear the gesture bar, not touch it.
        insets.bottom + theme.space['4']
      : clearanceAboveTabBar(tabBarHeight, insets.bottom);
  const list = (
    <Animated.FlatList<T>
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
      onScroll={onScroll}
      scrollEventThrottle={16}
      contentContainerStyle={[styles.content, { paddingBottom: end }, contentContainerStyle]}
      ListHeaderComponent={
        largeTitle === null ? (
          ListHeaderComponent
        ) : (
          <>
            {largeTitle}
            {typeof ListHeaderComponent === 'function' ? (
              <ListHeaderComponent />
            ) : (
              ListHeaderComponent
            )}
          </>
        )
      }
      {...rest}
    />
  );
  if (onRefresh === undefined) return list;
  return (
    <PullToRefresh atTop={atTop} refreshing={refreshing} onRefresh={onRefresh}>
      {list}
    </PullToRefresh>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'] },
});
