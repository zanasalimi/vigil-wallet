import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';
import { badgeFontSize, badgeHeight, badgeIconSize } from './metrics';

export const badgeVariants = ['neutral', 'safe', 'warning', 'danger'] as const;
export type BadgeVariant = (typeof badgeVariants)[number];

export interface BadgeProps {
  variant: BadgeVariant;
  label: string;
  /** A 14 point glyph before the label, as the kit's Hidden badge has. */
  icon?: IconName;
  testID?: string;
}

const looks: Readonly<Record<BadgeVariant, { background: string; foreground: string }>> = {
  neutral: {
    background: theme.color.background['surface-2'],
    foreground: theme.color.text.secondary,
  },
  safe: { background: theme.color.status['safe-bg'], foreground: theme.color.status.safe },
  warning: { background: theme.color.status['warning-bg'], foreground: theme.color.status.warning },
  danger: { background: theme.color.status['danger-bg'], foreground: theme.color.status.danger },
};

/** A short status label. The words carry the meaning; the tint only supports them. */
export function Badge({ variant, label, icon, testID = 'badge' }: BadgeProps) {
  const look = looks[variant];
  return (
    <View testID={testID} style={[styles.badge, { backgroundColor: look.background }]}>
      {icon === undefined ? null : (
        <Icon name={icon} size={badgeIconSize} color={look.foreground} testID={`${testID}-icon`} />
      )}
      <AppText variant="caption" weight="600" style={[styles.label, { color: look.foreground }]}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: theme.space['1'],
    borderRadius: theme.radius.full,
    height: badgeHeight,
    justifyContent: 'center',
    paddingHorizontal: theme.space['2.5'],
  },
  label: { fontSize: badgeFontSize, letterSpacing: 0 },
});
