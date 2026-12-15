import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { DotMatrix } from './DotMatrix';
import { useReducedMotion } from './useReducedMotion';

export interface SpinnerProps {
  color?: string;
  size?: number;
  testID?: string;
}

const spinnerSize = 22;
const staticDots = 3;

/**
 * A small ring of dots that turns on the UI thread. Under reduced motion it is three still dots,
 * and the words next to it carry the meaning.
 */
export function Spinner({
  color = theme.color.text.primary,
  size = spinnerSize,
  testID = 'spinner',
}: SpinnerProps) {
  const reduced = useReducedMotion();
  if (reduced) {
    const dot = Math.round(size / 5);
    return (
      <View
        testID={`${testID}-still`}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.still, { height: size, width: size, gap: dot / 2 }]}
      >
        {Array.from({ length: staticDots }, (_, index) => (
          <View
            key={index}
            style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: color }}
          />
        ))}
      </View>
    );
  }
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <DotMatrix pattern="spin" size={size} color={color} floor={0.12} />
    </View>
  );
}

const styles = StyleSheet.create({
  still: { alignItems: 'center', flexDirection: 'row', justifyContent: 'center' },
});
