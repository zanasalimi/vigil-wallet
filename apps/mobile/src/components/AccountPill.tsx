import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Monogram } from './Monogram';

export interface AccountPillProps {
  name: string;
  testID?: string;
}

/** The account at the top of Home: a round monogram and the name. */
export function AccountPill({ name, testID = 'account-pill' }: AccountPillProps) {
  return (
    <View testID={testID} accessible accessibilityLabel={name} style={styles.pill}>
      <Monogram name={name} size="sm" />
      <AppText variant="callout" weight="600" numberOfLines={1} style={styles.name}>
        {name}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    minHeight: theme.size['touch-min-ios'],
    maxWidth: '70%',
    paddingLeft: theme.space['1.5'],
    paddingRight: theme.space['3'],
  },
  name: { flexShrink: 1 },
});
