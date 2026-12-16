import { Children, Fragment, type ReactNode } from 'react';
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
        <Fragment key={index}>
          {index === 0 ? null : <View testID="settings-divider" style={styles.divider} />}
          {child}
        </Fragment>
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
  // The hairline stops short of the card's edge, so it runs under the text, not under the corners.
  divider: {
    backgroundColor: theme.color.border.hairline,
    height: StyleSheet.hairlineWidth,
    marginHorizontal: theme.space['4'],
  },
});
