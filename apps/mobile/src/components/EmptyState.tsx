import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { GuardianMark } from './GuardianMark';
import type { GuardianMood } from './guardian';
import { Icon, type IconName } from './Icon';

export interface EmptyStateProps {
  title: string;
  body: string;
  icon?: IconName;
  /** Shows the guardian in this mood instead of an icon, for states that are calm rather than broken. */
  mood?: GuardianMood;
  /** At most one action, as the design system allows. */
  actionLabel?: string;
  onAction?: () => void;
  testID?: string;
}

export function EmptyState({
  title,
  body,
  icon = 'info',
  mood,
  actionLabel,
  onAction,
  testID = 'empty-state',
}: EmptyStateProps) {
  return (
    <View testID={testID} accessibilityRole="summary" style={styles.container}>
      {mood === undefined ? (
        <View style={styles.mark}>
          <Icon name={icon} size={theme.size['icon-lg']} color={theme.color.text.secondary} />
        </View>
      ) : (
        <View style={styles.guardian}>
          <GuardianMark size="md" mood={mood} decorative />
        </View>
      )}
      <AppText variant="headline" accessibilityRole="header" style={styles.center}>
        {title}
      </AppText>
      {body === '' ? null : (
        <AppText variant="subhead" color="secondary" style={styles.center}>
          {body}
        </AppText>
      )}
      {actionLabel !== undefined && onAction !== undefined ? (
        <View style={styles.action}>
          <Button
            label={actionLabel}
            onPress={onAction}
            variant="secondary"
            size="md"
            width="auto"
          />
        </View>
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
  guardian: { marginBottom: theme.space['2'] },
  // An auto-width button aligns itself to the start, so it needs its own centred slot.
  action: { alignItems: 'center', alignSelf: 'stretch' },
  center: { textAlign: 'center' },
});
