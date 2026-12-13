import { Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { liveRegion, useAnnounceChange } from './a11y';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';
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
  /** Makes the whole banner the button, with a chevron instead of the action text. */
  link?: boolean;
  testID?: string;
}

// Danger, backup and limited-protection banners describe a state that persists, so the
// type refuses a way to dismiss them. Hiding them would hide the risk.
export type BannerProps =
  | (BannerBase & { variant: 'info' | 'warning'; onDismiss?: () => void })
  | (BannerBase & { variant: 'danger' | 'backup' | 'limited-protection'; onDismiss?: never });

interface Look {
  name: string;
  icon: IconName;
  background: string;
  iconBackground: string;
  iconForeground: string;
  alert: boolean;
}

const looks: Readonly<Record<BannerVariant, Look>> = {
  info: {
    name: 'Information',
    icon: 'info',
    background: theme.color.background['surface-1'],
    iconBackground: theme.color.background['surface-3'],
    iconForeground: theme.color.text.primary,
    alert: false,
  },
  warning: {
    name: 'Warning',
    icon: 'warning',
    background: theme.color.status['warning-bg'],
    iconBackground: theme.color.status.warning,
    iconForeground: theme.color.text.inverse,
    alert: false,
  },
  danger: {
    name: 'Danger',
    icon: 'warning',
    background: theme.color.status['danger-bg'],
    iconBackground: theme.color.status.danger,
    iconForeground: theme.color.action['on-destructive'],
    alert: true,
  },
  backup: {
    name: 'Backup needed',
    icon: 'cloud',
    background: theme.color.status['warning-bg'],
    iconBackground: theme.color.status.warning,
    iconForeground: theme.color.text.inverse,
    alert: false,
  },
  'limited-protection': {
    name: 'Limited protection',
    icon: 'warning',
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
  link = false,
  testID = 'banner',
}: BannerProps) {
  const look = looks[variant];
  const spoken = `${look.name}. ${title}. ${message}`;
  useAnnounceChange(spoken);
  const content = (
    <>
      <View style={[styles.icon, { backgroundColor: look.iconBackground }]}>
        <Icon name={look.icon} size={theme.size['icon-md']} color={look.iconForeground} />
      </View>
      <View style={styles.text}>
        <AppText variant="callout" weight="600">
          {title}
        </AppText>
        <AppText variant="footnote" color="secondary">
          {message}
        </AppText>
      </View>
    </>
  );
  const container = [styles.container, { backgroundColor: look.background }];
  const live = {
    accessibilityRole: look.alert ? ('alert' as const) : undefined,
    ...liveRegion(look.alert ? 'assertive' : 'polite'),
  };

  // A link banner is one button, as in the design system; the chevron only hints at it.
  if (link && actionLabel !== undefined && onAction !== undefined) {
    return (
      <Pressable
        testID={testID}
        {...liveRegion(look.alert ? 'assertive' : 'polite')}
        accessibilityRole="button"
        accessibilityLabel={`${actionLabel}. ${look.name}. ${title}. ${message}`}
        onPress={onAction}
        style={[container, styles.pressable]}
      >
        {content}
        <Icon name="chevron-right" size={theme.size['icon-sm']} color={theme.color.text.tertiary} />
      </Pressable>
    );
  }

  return (
    <View testID={testID} {...live} style={container}>
      <View accessible accessibilityLabel={spoken} style={styles.group}>
        {content}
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
            {'×'}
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
    borderRadius: theme.radius.lg,
  },
  pressable: { minHeight: minTouchTarget() },
  icon: {
    width: iconSize,
    height: iconSize,
    borderRadius: iconSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  group: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['3'],
  },
  text: { flex: 1, minWidth: 0, gap: theme.space['0.5'] },
  action: {
    minHeight: minTouchTarget(),
    minWidth: minTouchTarget(),
    alignItems: 'center',
    justifyContent: 'center',
  },
});
