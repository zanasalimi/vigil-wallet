import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { reduceMotion } from '../motion/reduceMotion';
import {
  morphDistance,
  morphScale,
  nameMorphBlur,
  nameMorphLeaveShare,
  nameMorphTravel,
} from '../motion/rise';
import { AppText, type AppTextProps } from './AppText';
import { settle } from './motion';

export interface MorphTextProps extends Omit<AppTextProps, 'children'> {
  children: string;
  /**
   * `button` is the label swap of the kit's morph buttons. `name` is its name morph: the words trade places
   * through a blur, as the wallet name does when the wallet changes.
   */
  kind?: 'button' | 'name';
  /**
   * What the words are about. They morph only when this changes; a change of words under the same key,
   * such as a ticking count, is drawn in place. Defaults to the words themselves.
   */
  morphKey?: string;
  /** `start` sets the words against the leading edge of a row of text; `center` is for labels. */
  align?: 'center' | 'start';
}

/**
 * Text that changes in place the way the kit's morph buttons do: the new words rise 10 points
 * into view while they scale up from 96 percent, and the old ones lift away. It starts settled,
 * so a screen that mounts is not animated, and under reduced motion the swap is a cross-fade.
 */
export function MorphText({
  children,
  style,
  kind = 'button',
  morphKey = children,
  align = 'center',
  ...rest
}: MorphTextProps) {
  const [previous, setPrevious] = useState<string | null>(null);
  const progress = useSharedValue(1);
  const shown = useRef({ key: morphKey, text: children });
  // The travel of the name morph is a share of the line, so the line is measured.
  const lineHeight = useSharedValue(0);

  useEffect(() => {
    const last = shown.current;
    shown.current = { key: morphKey, text: children };
    if (last.key === morphKey) return;
    setPrevious(last.text);
    progress.value = 0;
    progress.value = settle(1, 'smooth');
  }, [children, morphKey, progress]);

  // The old layer stays only while the new one is arriving.
  useEffect(() => {
    if (previous === null) return;
    const timer = setTimeout(() => {
      setPrevious(null);
    }, settleMs);
    return () => {
      clearTimeout(timer);
    };
  }, [previous]);

  const incoming = useAnimatedStyle(() => {
    if (kind === 'name') {
      if (reduceMotion.value) return { opacity: progress.value };
      const left = 1 - progress.value;
      return {
        opacity: progress.value,
        transform: [{ translateY: left * nameMorphTravel * lineHeight.value }],
        filter: left > 0.01 ? [{ blur: left * nameMorphBlur }] : [],
      };
    }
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
    if (kind === 'name') {
      if (reduceMotion.value) return { opacity: 1 - progress.value };
      const gone = Math.min(1, progress.value / nameMorphLeaveShare);
      return {
        opacity: 1 - gone,
        transform: [{ translateY: -gone * nameMorphTravel * lineHeight.value }],
        filter: gone > 0.01 ? [{ blur: gone * nameMorphBlur }] : [],
      };
    }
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
    <View style={[styles.cell, align === 'start' ? styles.cellStart : null]}>
      {previous === null ? null : (
        <Animated.View
          testID="morph-previous"
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.previous, align === 'start' ? styles.previousStart : null, outgoing]}
        >
          <AppText {...rest} style={style}>
            {previous}
          </AppText>
        </Animated.View>
      )}
      <Animated.View
        style={incoming}
        onLayout={(event) => {
          lineHeight.value = event.nativeEvent.layout.height;
        }}
      >
        <AppText {...rest} style={style}>
          {children}
        </AppText>
      </Animated.View>
    </View>
  );
}

// Long enough for the smooth spring to come to rest (about 0.5 s), then the old layer is dropped.
const settleMs = 700;

const styles = StyleSheet.create({
  cell: { alignItems: 'center', justifyContent: 'center', flexShrink: 1 },
  cellStart: { alignItems: 'flex-start' },
  previousStart: { alignItems: 'flex-start' },
  previous: { alignItems: 'center', justifyContent: 'center', position: 'absolute' },
});
