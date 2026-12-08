import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';

export interface AccountPillProps {
  name: string;
  testID?: string;
}

function initial(name: string): string {
  return (Array.from(name.trim())[0] ?? '?').toUpperCase();
}

/** The account at the top of Home: a round monogram and the name. */
export function AccountPill({ name, testID = 'account-pill' }: AccountPillProps) {
  return (
    <View testID={testID} accessible accessibilityLabel={name} style={styles.pill}>
      <View style={styles.avatar} accessibilityElementsHidden importantForAccessibility="no">
        <AppText variant="subhead" weight="600">
          {initial(name)}
        </AppText>
      </View>
      <AppText variant="callout" weight="600" numberOfLines={1} style={styles.name}>
        {name}
      </AppText>
    </View>
  );
}

const avatar = theme.size['touch-min-ios'] - theme.space['3'];

const styles = StyleSheet.create({
  pill: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    height: theme.size['touch-min-ios'],
    maxWidth: '70%',
    paddingLeft: theme.space['1.5'],
    paddingRight: theme.space['3'],
  },
  avatar: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-4'],
    borderRadius: theme.radius.full,
    height: avatar,
    justifyContent: 'center',
    width: avatar,
  },
  name: { flexShrink: 1 },
});
