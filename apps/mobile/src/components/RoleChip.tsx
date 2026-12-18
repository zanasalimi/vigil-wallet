import { StyleSheet, View } from 'react-native';

import { componentCopy } from '../copy/components';
import { theme } from '../theme';
import { AppText } from './AppText';
import { Icon } from './Icon';

export const vaultRoles = ['owner', 'guardian'] as const;
export type VaultRole = (typeof vaultRoles)[number];

export interface RoleChipProps {
  role: VaultRole;
  testID?: string;
}

/** The role is an icon and a word, never a colour: the chip is the same grey for both. */
export function RoleChip({ role, testID = 'role-chip' }: RoleChipProps) {
  const word = role === 'owner' ? componentCopy.role.owner : componentCopy.role.guardian;
  return (
    <View testID={testID} style={styles.chip}>
      <Icon
        name={role === 'owner' ? 'vault' : 'guardian'}
        size={theme.size['icon-sm']}
        color={theme.color.text.secondary}
      />
      <AppText variant="caption" weight="600" color="secondary">
        {word}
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
    gap: theme.space['1'],
    paddingHorizontal: theme.space['2.5'],
    paddingVertical: theme.space['1'],
  },
});
