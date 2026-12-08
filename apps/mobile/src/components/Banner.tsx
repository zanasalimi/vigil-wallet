import { Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { minTouchTarget } from './metrics';

export const bannerVariants = [
  'info',
  'warning',
  'danger',
  'backup',
  'limited-protection',
] as const;

export type BannerVariant = (typeof bannerVariants)[number];

interface BannerBase {
  title: string;
  /** One line. Longer text belongs on its own screen. */
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  testID?: string;
}

// Danger, backup and limited-protection banners describe a state that persists, so the
// type refuses a way to dismiss them. Hiding them would hide the risk.
export type BannerProps =
  | (BannerBase & { variant: 'info' | 'warning'; onDismiss?: () => void })
  | (BannerBase & { variant: 'danger' | 'backup' | 'limited-protection'; onDismiss?: never });

interface Look {
  name: string;
  glyph: string;
  background: string;
  iconBackground: string;
  iconForeground: string;
  alert: boolean;
}

const looks: Readonly<Record<BannerVariant, Look>> = {
  info: {
    name: 'Information',
    glyph: 'i',
    background: theme.color.background['surface-1'],
    iconBackground: theme.color.background['surface-3'],
    iconForeground: theme.color.text.primary,
    alert: false,
  },
  warning: {
    name: 'Warning',
    glyph: '!',
    background: theme.color.status['warning-bg'],
    iconBackground: theme.color.status.warning,
    iconForeground: theme.color.text.inverse,
    alert: false,
  },
  danger: {
    name: 'Danger',
    glyph: '!',
    background: theme.color.status['danger-bg'],
    iconBackground: theme.color.status.danger,
    iconForeground: theme.color.action['on-destructive'],
    alert: true,
  },
  backup: {
    name: 'Backup needed',
    glyph: '\u2191',
    background: theme.color.status['warning-bg'],
    iconBackground: theme.color.status.warning,
    iconForeground: theme.color.text.inverse,
    alert: false,
  },
  'limited-protection': {
    name: 'Limited protection',
    glyph: '\u2297',
    background: theme.color.status['warning-bg'],
    iconBackground: theme.color.status.warning,
    iconForeground: theme.color.text.inverse,
    alert: true,
  },
};

const iconSize = theme.size['button-md'] - theme.space['2'];

export function Banner({
  variant,
  title,
  message,
  actionLabel,
  onAction,
  onDismiss,
  testID = 'banner',
}: BannerProps) {
  const look = looks[variant];
  return (
    <View
      testID={testID}
      accessibilityRole={look.alert ? 'alert' : undefined}
      accessibilityLiveRegion={look.alert ? 'assertive' : 'polite'}
      style={[styles.container, { backgroundColor: look.background }]}
    >
      <View
        accessible
        accessibilityLabel={look.name}
        style={[styles.icon, { backgroundColor: look.iconBackground }]}
      >
        <AppText variant="headline" style={{ color: look.iconForeground }}>
          {look.glyph}
        </AppText>
      </View>
      <View style={styles.text}>
        <AppText variant="callout" weight="600">
          {title}
        </AppText>
        <AppText variant="footnote" color="secondary">
          {message}
        </AppText>
      </View>
      {actionLabel !== undefined && onAction !== undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onAction}
          style={styles.action}
        >
          <AppText variant="subhead" weight="600">
            {actionLabel}
          </AppText>
        </Pressable>
      ) : null}
      {onDismiss === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          onPress={onDismiss}
          style={styles.action}
        >
          <AppText variant="headline" color="secondary" importantForAccessibility="no">
            {'\u00d7'}
          </AppText>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['3'],
    paddingVertical: theme.space['3'],
    paddingLeft: theme.space['3.5'],
    paddingRight: theme.space['3'],
    borderRadius: theme.radius.xl,
  },
  icon: {
    width: iconSize,
    height: iconSize,
    borderRadius: iconSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, minWidth: 0, gap: theme.space['0.5'] },
  action: {
    minHeight: minTouchTarget(),
    minWidth: minTouchTarget(),
    alignItems: 'center',
    justifyContent: 'center',
  },
});
