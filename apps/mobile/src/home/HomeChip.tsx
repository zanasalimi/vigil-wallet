import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Icon, type IconName } from '../components/Icon';
import { theme } from '../theme';

export interface HomeChipProps {
  label: string;
  icon?: IconName;
  testID?: string;
}

/** A quiet label beside the protection pill, for what kind of thing Home is showing. */
export function HomeChip({ label, icon, testID = 'home-chip' }: HomeChipProps) {
  return (
    <View testID={testID} accessible accessibilityLabel={label} style={styles.chip}>
      {icon === undefined ? null : (
        <Icon name={icon} size={theme.size['icon-sm']} color={theme.color.text.secondary} />
      )}
      <AppText variant="caption" weight="600" color="secondary" importantForAccessibility="no">
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['1.5'],
    paddingHorizontal: theme.space['2.5'],
    paddingVertical: theme.space['1'],
  },
});
