import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';

export const badgeVariants = ['neutral', 'safe', 'warning', 'danger'] as const;
export type BadgeVariant = (typeof badgeVariants)[number];

export interface BadgeProps {
  variant: BadgeVariant;
  label: string;
  testID?: string;
}

const looks: Readonly<Record<BadgeVariant, { background: string; foreground: string }>> = {
  neutral: {
    background: theme.color.background['surface-3'],
    foreground: theme.color.text.secondary,
  },
  safe: { background: theme.color.status['safe-bg'], foreground: theme.color.status.safe },
  warning: { background: theme.color.status['warning-bg'], foreground: theme.color.status.warning },
  danger: { background: theme.color.status['danger-bg'], foreground: theme.color.status.danger },
};

/** A short status label. The words carry the meaning; the tint only supports them. */
export function Badge({ variant, label, testID = 'badge' }: BadgeProps) {
  const look = looks[variant];
  return (
    <View testID={testID} style={[styles.badge, { backgroundColor: look.background }]}>
      <AppText variant="caption" weight="600" style={{ color: look.foreground }}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    borderRadius: theme.radius.xs,
    paddingHorizontal: theme.space['2'],
    paddingVertical: theme.space['0.5'],
  },
});
