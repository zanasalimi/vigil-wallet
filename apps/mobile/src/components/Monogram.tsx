import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';

export const monogramSizes = ['sm', 'md'] as const;
export type MonogramSize = (typeof monogramSizes)[number];

export interface MonogramProps {
  name: string;
  size?: MonogramSize;
}

const dimensions: Readonly<Record<MonogramSize, number>> = {
  sm: theme.size['touch-min-ios'] - theme.space['3'],
  md: theme.size['touch-min-ios'],
};

function initial(name: string): string {
  return (Array.from(name.trim())[0] ?? '?').toUpperCase();
}

/** A round first letter standing in for a face. Decorative: the name beside it is the label. */
export function Monogram({ name, size = 'md' }: MonogramProps) {
  const side = dimensions[size];
  return (
    <View
      testID="monogram"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.circle, { height: side, width: side }]}
    >
      <AppText variant={size === 'sm' ? 'subhead' : 'headline'} weight="600">
        {initial(name)}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-4'],
    borderRadius: theme.radius.full,
    justifyContent: 'center',
  },
});
