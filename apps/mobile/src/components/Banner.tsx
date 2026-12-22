import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { componentCopy } from '../copy/components';
import { riseIn, riseOut } from '../motion/rise';
import { theme } from '../theme';
import { liveRegion, useAnnounceChange } from './a11y';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { IconButton } from './IconButton';
import { bannerDisc } from './metrics';
import { usePressPhysics } from './motion';

export const bannerVariants = [
  'info',
  'warning',
  'danger',
  'backup',
  'limited-protection',
  'delay-note',
  'device',
  'permission',
] as const;

export type BannerVariant = (typeof bannerVariants)[number];

interface BannerBase {
  title: string;
  /** One line. Longer text belongs on its own screen. */
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Replaces the glyph the variant draws, for a notice the variants do not name. */
  icon?: IconName;
  /** Makes the whole banner the button, with a chevron instead of the action button. */
  link?: boolean;
  /** The action is working: its button spins, says so to a screen reader and cannot be pressed again. */
  loading?: boolean;
  /**
   * `cut` removes the banner without the fade. The last banner of a stack uses it, because a fading
   * layer that no longer takes room would hang over whatever moves up into its place.
   */
  leaves?: 'fade' | 'cut';
  testID?: string;
}

// Danger, backup and limited-protection banners describe a state that persists, so the
// type refuses a way to dismiss them. Hiding them would hide the risk.
export type BannerProps =
  | (BannerBase & { variant: 'info' | 'warning'; onDismiss?: () => void })
  | (BannerBase & {
      variant: 'danger' | 'backup' | 'limited-protection' | 'device';
      onDismiss?: never;
    })
  | (BannerBase & { variant: 'delay-note' | 'permission'; onDismiss?: () => void });

interface Look {
  name: string;
  icon: IconName;
  background: string;
  iconBackground: string;
  iconForeground: string;
  /** The line under the title is tinted to suit the banner; plain information stays grey. */
  body: string;
  alert: boolean;
}

const neutral = {
  background: theme.color.background['surface-1'],
  iconBackground: theme.color.background['surface-3'],
  iconForeground: theme.color.text.primary,
  body: theme.color.text.secondary,
} as const;

const warn = {
  background: theme.color.status['warning-bg'],
  iconBackground: theme.color.status.warning,
  iconForeground: theme.color.text.inverse,
  body: theme.color.status['warning-text'],
} as const;

const danger = {
  background: theme.color.status['danger-bg'],
  iconBackground: theme.color.status.danger,
  iconForeground: theme.color.action['on-destructive'],
  body: theme.color.status['danger-text'],
} as const;

const looks: Readonly<Record<BannerVariant, Look>> = {
  info: { ...neutral, name: 'Information', icon: 'info', alert: false },
  warning: { ...warn, name: 'Warning', icon: 'alert', alert: false },
  danger: { ...danger, name: 'Danger', icon: 'alert', alert: true },
  backup: { ...warn, name: 'Backup needed', icon: 'key', alert: false },
  'limited-protection': { ...warn, name: 'Limited protection', icon: 'serverOff', alert: true },
  // A phone that may be compromised cannot be dismissed: hiding it would hide the risk.
  device: { ...danger, name: 'Device', icon: 'secWarn', alert: true },
  'delay-note': { ...neutral, name: 'Delay', icon: 'timer', alert: false },
  permission: { ...warn, name: 'Permission needed', icon: 'bellOff', alert: false },
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function Banner({
  variant,
  title,
  message,
  actionLabel,
  onAction,
  onDismiss,
  icon,
  link = false,
  loading = false,
  leaves = 'fade',
  testID = 'banner',
}: BannerProps) {
  const look = looks[variant];
  const spoken = `${look.name}. ${title}. ${message}`;
  const physics = usePressPhysics({ soft: true });
  useAnnounceChange(spoken);
  const disc = (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.icon, { backgroundColor: look.iconBackground }]}
    >
      <Icon name={icon ?? look.icon} size={theme.size['icon-field']} color={look.iconForeground} />
    </View>
  );
  const words = (
    <>
      <AppText variant="callout" weight="600">
        {title}
      </AppText>
      <AppText variant="detail" weight="400" style={{ color: look.body }}>
        {message}
      </AppText>
    </>
  );
  const container = [styles.container, { backgroundColor: look.background }];
  const live = {
    accessibilityRole: look.alert ? ('alert' as const) : undefined,
    ...liveRegion(look.alert ? 'assertive' : 'polite'),
  };
  const motion = leaves === 'cut' ? { entering: riseIn } : { entering: riseIn, exiting: riseOut };

  // A link banner is one button, as in the design system; the chevron only hints at it.
  if (link && actionLabel !== undefined && onAction !== undefined) {
    return (
      <AnimatedPressable
        testID={testID}
        {...motion}
        {...liveRegion(look.alert ? 'assertive' : 'polite')}
        accessibilityRole="button"
        accessibilityLabel={`${actionLabel}. ${look.name}. ${title}. ${message}`}
        onPress={onAction}
        onLayout={physics.onLayout}
        onPressIn={physics.pressIn}
        onPressOut={physics.pressOut}
        style={[container, physics.style]}
      >
        {disc}
        <View style={[styles.text, styles.words]}>{words}</View>
        <Icon name="chevR" size={theme.size['icon-sm']} color={theme.color.text.primary} />
      </AnimatedPressable>
    );
  }

  // The action sits in the text column, under the message, so the words keep the full width at any
  // text size and the button lines up with them instead of floating beside them.
  const action =
    actionLabel !== undefined && onAction !== undefined ? (
      <View style={styles.action} testID={`${testID}-action-slot`}>
        <Button
          label={actionLabel}
          variant="secondary"
          size="sm"
          width="auto"
          state={loading ? 'loading' : 'default'}
          onPress={onAction}
        />
      </View>
    ) : null;
  const dismiss =
    onDismiss === undefined ? null : (
      <IconButton
        icon="close"
        label={componentCopy.banner.dismiss}
        size="sm"
        tone="clear"
        onPress={onDismiss}
        testID="banner-dismiss"
      />
    );

  return (
    <Animated.View testID={testID} {...motion} {...live} style={container}>
      {disc}
      <View style={styles.text} testID={`${testID}-text`}>
        <View accessible accessibilityLabel={spoken} style={styles.words}>
          {words}
        </View>
        {action}
      </View>
      {dismiss}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.space['3'],
    // The kit leaves a little less room on the right, where the button or chevron sits.
    paddingVertical: theme.space['3'],
    paddingLeft: theme.space['3.5'],
    paddingRight: theme.space['3'],
    borderRadius: theme.radius.tile,
  },
  icon: {
    width: bannerDisc,
    height: bannerDisc,
    borderRadius: bannerDisc / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, minWidth: 0 },
  words: { gap: theme.space['1'] },
  // The kit leaves 10 below the description; the first line of text stays level with the icon disc.
  action: { alignSelf: 'flex-start', marginTop: theme.space['2.5'] },
});
