import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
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
  testID?: string;
}

export function EmptyState({
  title,
  body,
  mood = 'idle',
  actionLabel,
  onAction,
  testID = 'empty-state',
}: EmptyStateProps) {
  const { compactHeight } = useLayout();
  return (
    <View testID={testID} accessibilityRole="summary" style={styles.container}>
      <View style={styles.guardian}>
        <GuardianMark size={compactHeight ? 'sm' : 'md'} mood={mood} decorative />
      </View>
      <AppText variant="title-2" accessibilityRole="header" style={styles.center}>
        {title}
      </AppText>
      {body === '' ? null : (
        <AppText variant="callout" color="secondary" style={styles.center}>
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
  guardian: { marginBottom: theme.space['2'] },
  // An auto-width button aligns itself to the start of the cross axis, which would pin it to the left
  // of a column; in a row the same alignment is vertical and the slot centres it.
  action: { flexDirection: 'row', justifyContent: 'center', alignSelf: 'stretch' },
  center: { textAlign: 'center' },
});
