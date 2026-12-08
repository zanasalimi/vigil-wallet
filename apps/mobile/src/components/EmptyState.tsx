import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

export interface EmptyStateProps {
  title: string;
  body: string;
  icon?: IconName;
  /** At most one action, as the design system allows. */
  actionLabel?: string;
  onAction?: () => void;
  testID?: string;
}

export function EmptyState({
  title,
  body,
  icon = 'info',
  actionLabel,
  onAction,
  testID = 'empty-state',
}: EmptyStateProps) {
  return (
    <View testID={testID} accessibilityRole="summary" style={styles.container}>
      <View style={styles.mark}>
        <Icon name={icon} size={theme.size['icon-lg']} color={theme.color.text.secondary} />
      </View>
      <AppText variant="headline" style={styles.center}>
        {title}
      </AppText>
      <AppText variant="subhead" color="secondary" style={styles.center}>
        {body}
      </AppText>
      {actionLabel !== undefined && onAction !== undefined ? (
        <Button label={actionLabel} onPress={onAction} variant="secondary" size="md" width="auto" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: theme.space['2'],
    padding: theme.space['6'],
  },
  mark: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    height: theme.size['button-lg'],
    justifyContent: 'center',
    marginBottom: theme.space['2'],
    width: theme.size['button-lg'],
  },
  center: { textAlign: 'center' },
});
