import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { GuardianMark } from './GuardianMark';
import type { GuardianMood } from './guardian';
import { useLayout } from '../layout/useLayout';

export interface EmptyStateProps {
  title: string;
  body: string;
  /** Idle for a calm empty list, asleep when something is paused, warn for a blocked state. */
  mood?: GuardianMood;
  /** At most one action, as the design system allows. */
  actionLabel?: string;
  onAction?: () => void;
  /** Drawn before the action's label, as the kit's Scan a code button does. */
  actionIcon?: IconName;
  /** Quiet by default; the one empty state whose only way forward is the action asks for primary. */
  actionVariant?: 'primary' | 'secondary';
  testID?: string;
}

export function EmptyState({
  title,
  body,
  mood = 'idle',
  actionLabel,
  onAction,
  actionIcon,
  actionVariant = 'secondary',
  testID = 'empty-state',
}: EmptyStateProps) {
  const { compactHeight } = useLayout();
  return (
    <View testID={testID} accessibilityRole="summary" style={styles.container}>
      <View style={styles.guardian}>
        <GuardianMark size={compactHeight ? 'sm' : 'md'} mood={mood} decorative />
      </View>
      <AppText variant="headline" accessibilityRole="header" style={styles.center}>
        {title}
      </AppText>
      {body === '' ? null : (
        <AppText variant="subhead" color="secondary" style={[styles.center, styles.body]}>
          {body}
        </AppText>
      )}
      {actionLabel !== undefined && onAction !== undefined ? (
        <View style={styles.action}>
          <Button
            label={actionLabel}
            onPress={onAction}
            variant={actionVariant}
            size="md"
            width="auto"
            {...(actionIcon === undefined
              ? {}
              : {
                  icon: (
                    <Icon
                      name={actionIcon}
                      testID="empty-action-icon"
                      size={theme.size['icon-sm']}
                      color={
                        actionVariant === 'primary'
                          ? theme.color.action['on-primary']
                          : theme.color.action['on-secondary']
                      }
                    />
                  ),
                })}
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
  guardian: { marginBottom: theme.space['2'] },
  // An auto-width button aligns itself to the start of the cross axis, which would pin it to the left
  // of a column; in a row the same alignment is vertical and the slot centres it.
  action: {
    marginTop: theme.space['2'],
    flexDirection: 'row',
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  center: { textAlign: 'center' },
  // The kit holds the line to 260 points.
  body: { maxWidth: 260 },
});
