import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { reduceMotion } from '../motion/reduceMotion';
import { theme } from '../theme';
import { Icon } from './Icon';

/** The page plate on the setup step, and the smaller one on the sheet that offers biometrics again. */
export const biometricPlateSizes = {
  page: { size: 132, radius: 40 },
  /** The setup page on a screen under 700 tall. */
  pageCompact: { size: 112, radius: 40 },
  sheet: { size: 96, radius: 30 },
} as const;

export type BiometricPlateSize = keyof typeof biometricPlateSizes;
export type BiometricPlatePhase = 'idle' | 'scanning' | 'on';

export interface BiometricPlateProps {
  size: BiometricPlateSize;
  /** A face or a fingerprint, as the phone's sensor says. */
  sensor: 'face' | 'finger';
  phase: BiometricPlatePhase;
  testID?: string;
}

// The scan line sweeps twice, 620 ms each, then the plate turns green.
const sweepMs = 620;
const sweeps = 2;
const sweepFrom = 0.22;
const sweepSpan = 0.56;
const fadeEdge = 0.15;
const scanInset = theme.space['5'] + 2;

/** The plate that stands in for the sensor: a scan line while the system asks, then green. */
export function BiometricPlate({
  size,
  sensor,
  phase,
  testID = 'biometric-plate',
}: BiometricPlateProps) {
  const { size: edge, radius } = biometricPlateSizes[size];
  const sweep = useSharedValue(0);
  const scanning = phase === 'scanning';

  useEffect(() => {
    if (!scanning || reduceMotion.value) {
      cancelAnimation(sweep);
      sweep.value = 0;
      return;
    }
    sweep.value = 0;
    sweep.value = withRepeat(
      withTiming(1, { duration: sweepMs, easing: Easing.bezier(0.45, 0, 0.55, 1) }),
      sweeps,
      false,
    );
    return () => {
      cancelAnimation(sweep);
    };
  }, [scanning, sweep]);

  const line = useAnimatedStyle(() => {
    const t = sweep.value;
    const opacity = t < fadeEdge ? t / fadeEdge : t > 1 - fadeEdge ? (1 - t) / fadeEdge : 1;
    return { opacity: t === 0 ? 0 : opacity, top: (sweepFrom + sweepSpan * t) * edge };
  });

  const on = phase === 'on';
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.plate,
        {
          width: edge,
          height: edge,
          borderRadius: radius,
          backgroundColor: on ? theme.color.status['safe-bg'] : theme.color.background['surface-1'],
        },
      ]}
    >
      {scanning ? <Animated.View testID={`${testID}-scan`} style={[styles.scan, line]} /> : null}
      <Icon
        name={on ? 'checkCircle' : sensor === 'face' ? 'faceid' : 'finger'}
        size={theme.size['icon-xl']}
        color={on ? theme.color.status.safe : theme.color.text.primary}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  plate: {
    alignItems: 'center',
    alignSelf: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  scan: {
    backgroundColor: theme.color.text.primary,
    borderRadius: 1,
    height: 2,
    left: scanInset,
    position: 'absolute',
    right: scanInset,
  },
});
