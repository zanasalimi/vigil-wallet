import { Children, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';

export interface SettingsGroupProps {
  children: ReactNode;
  testID?: string;
}

/** Rows on one rounded surface with a hairline between them, as the kit draws a settings group. */
export function SettingsGroup({ children, testID }: SettingsGroupProps) {
  const items = Children.toArray(children);
  return (
    <View style={styles.group} {...(testID === undefined ? {} : { testID })}>
      {items.map((child, index) => (
        <View key={index} style={index === 0 ? undefined : styles.divider}>
          {child}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    overflow: 'hidden',
  },
  divider: {
    borderTopColor: theme.color.border.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
