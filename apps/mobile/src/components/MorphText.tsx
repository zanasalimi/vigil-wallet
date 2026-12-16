import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { reduceMotion } from '../motion/reduceMotion';
import { morphDistance, morphScale } from '../motion/rise';
import { AppText, type AppTextProps } from './AppText';
import { settle } from './motion';

export interface MorphTextProps extends Omit<AppTextProps, 'children'> {
  children: string;
}

/**
 * Text that changes in place the way the kit's morph buttons do: the new words rise 10 points
 * into view while they scale up from 96 percent, and the old ones lift away. It starts settled,
 * so a screen that mounts is not animated, and under reduced motion the swap is a cross-fade.
 */
export function MorphText({ children, style, ...rest }: MorphTextProps) {
  const [layers, setLayers] = useState<{ current: string; previous: string | null }>({
    current: children,
    previous: null,
  });
  const progress = useSharedValue(1);
  const shown = useRef(children);

  useEffect(() => {
    if (shown.current === children) return;
    const previous = shown.current;
    shown.current = children;
    setLayers({ current: children, previous });
    progress.value = 0;
    progress.value = settle(1, 'smooth');
  }, [children, progress]);

  // The old layer stays only while the new one is arriving.
  useEffect(() => {
    if (layers.previous === null) return;
    const timer = setTimeout(() => {
      setLayers((now) => ({ ...now, previous: null }));
    }, settleMs);
    return () => {
      clearTimeout(timer);
    };
  }, [layers]);

  const incoming = useAnimatedStyle(() => {
    if (reduceMotion.value) return { opacity: progress.value };
    return {
      opacity: progress.value,
      transform: [
        { translateY: (1 - progress.value) * morphDistance },
        { scale: morphScale + (1 - morphScale) * progress.value },
      ],
    };
  });
  const outgoing = useAnimatedStyle(() => {
    if (reduceMotion.value) return { opacity: 1 - progress.value };
    return {
      opacity: 1 - progress.value,
      transform: [
        { translateY: -progress.value * morphDistance },
        { scale: 1 - (1 - morphScale) * progress.value },
      ],
    };
  });

  return (
    <View style={styles.cell}>
      {layers.previous === null ? null : (
        <Animated.View
          testID="morph-previous"
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.previous, outgoing]}
        >
          <AppText {...rest} style={style}>
            {layers.previous}
          </AppText>
        </Animated.View>
      )}
      <Animated.View style={incoming}>
        <AppText {...rest} style={style}>
          {layers.current}
        </AppText>
      </Animated.View>
    </View>
  );
}

// Long enough for the smooth spring to come to rest (about 0.5 s), then the old layer is dropped.
const settleMs = 700;

const styles = StyleSheet.create({
  cell: { alignItems: 'center', justifyContent: 'center', flexShrink: 1 },
  previous: { alignItems: 'center', justifyContent: 'center', position: 'absolute' },
});
