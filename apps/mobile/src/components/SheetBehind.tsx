import type { ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { behindValues, sheetBehind } from '../motion/sheetBehind';
import { useModalOpen } from './modalOpen';

/**
 * Wraps the screens a sheet opens over. On iOS the whole screen shrinks, drops and dims as the
 * sheet rises, as the kit's does; Android keeps the screen still, as the kit's does.
 */
export function SheetBehind({ children }: { children: ReactNode }) {
  const style = useAnimatedStyle(() => {
    const behind = behindValues(sheetBehind.value);
    return {
      transform: [{ translateY: behind.translateY }, { scale: behind.scale }],
      filter: behind.brightness < 1 ? [{ brightness: behind.brightness }] : [],
      borderRadius: behind.radius,
    };
  });
  const covered = useModalOpen();
  const hidden = {
    importantForAccessibility: covered ? ('no-hide-descendants' as const) : ('auto' as const),
    accessibilityElementsHidden: covered,
  };
  if (Platform.OS !== 'ios') {
    return (
      <View testID="sheet-behind" collapsable={false} style={styles.fill} {...hidden}>
        {children}
      </View>
    );
  }
  return (
    <Animated.View testID="sheet-behind" style={[styles.fill, style]} {...hidden}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1, overflow: 'hidden' } });
