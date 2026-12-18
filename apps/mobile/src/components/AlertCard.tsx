import { Pressable, StyleSheet, View } from 'react-native';

import { alertsCopy } from '../copy/alerts';
import { theme } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { minTouchTarget } from './metrics';

export const alertCardVariants = ['critical', 'warning', 'acknowledged', 'expected'] as const;
export type AlertCardVariant = (typeof alertCardVariants)[number];

export interface AlertCardProps {
  variant: AlertCardVariant;
  title: string;
  body: string;
  /** How long ago, already formatted. */
  time: string;
  /** Times the same alert came back; shown from the second. */
  repeats?: number;
  /** A line under the body for a handled card, such as when an expected alert is shown again. */
  note?: string;
  onOpen?: () => void;
  /** The glyph in the round plate; critical and warning cards default to the ones the design draws. */
  icon?: IconName;
  /** At most one action, as the design system allows. */
  action?: {
    label: string;
    onPress: () => void;
    busy?: boolean;
    icon?: IconName;
    /** `soft` is the kit's red-text button for stopping something; the default fills on a critical card. */
    tone?: 'default' | 'soft';
  };
  testID?: string;
}

const iconPlate = theme.size['button-md'] - theme.space['2'];

const looks: Readonly<
  Record<
    AlertCardVariant,
    {
      name: string;
      background: string;
      icon: string;
      iconForeground: string;
      opacity: number;
      body: string;
      glyph: IconName;
    }
  >
> = {
  critical: {
    name: 'Critical',
    background: theme.color.status['danger-bg'],
    icon: theme.color.status.danger,
    iconForeground: theme.color.action['on-destructive'],
    opacity: 1,
    body: theme.color.status['danger-text'],
    glyph: 'fire',
  },
  warning: {
    name: 'Warning',
    background: theme.color.background['surface-1'],
    icon: theme.color.status['warning-bg'],
    iconForeground: theme.color.status.warning,
    opacity: 1,
    body: theme.color.text.secondary,
    glyph: 'approvals',
  },
  acknowledged: {
    name: 'Handled',
    background: theme.color.background['surface-1'],
    icon: theme.color.background['surface-3'],
    iconForeground: theme.color.text.secondary,
    opacity: 0.6,
    body: theme.color.text.secondary,
    glyph: 'check',
  },
  expected: {
    name: 'Expected',
    background: theme.color.background['surface-1'],
    icon: theme.color.background['surface-3'],
    iconForeground: theme.color.text.secondary,
    opacity: 0.6,
    body: theme.color.text.secondary,
    glyph: 'check',
  },
};

/** One alert in the list. The level is written out, so colour is never the only signal. */
export function AlertCard({
  variant,
  title,
  body,
  time,
  repeats = 1,
  note,
  icon,
  onOpen,
  action,
  testID = 'alert-card',
}: AlertCardProps) {
  const look = looks[variant];
  return (
    // The header is the one control a screen reader finds; the rest of the card opens it too, so a
    // tap on the words or the padding is never lost.
    <Pressable
      accessible={false}
      onPress={onOpen}
      testID={testID}
      style={[styles.card, { backgroundColor: look.background }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${look.name}. ${title}. ${time}`}
        onPress={onOpen}
        hitSlop={(minTouchTarget() - iconPlate) / 2}
        style={styles.header}
      >
        <View style={[styles.icon, { backgroundColor: look.icon, opacity: look.opacity }]}>
          <Icon
            name={icon ?? look.glyph}
            size={theme.size['icon-md']}
            color={look.iconForeground}
          />
        </View>
        <AppText variant="callout" weight="600" style={styles.title}>
          {title}
        </AppText>
        <AppText variant="footnote" color="tertiary">
          {time}
        </AppText>
      </Pressable>
      <AppText variant="subhead" style={[styles.body, { color: look.body }]}>
        {body}
      </AppText>
      {repeats > 1 ? (
        <AppText variant="footnote" color="secondary" style={styles.extra}>
          {alertsCopy.count(repeats)}
        </AppText>
      ) : null}
      {note === undefined ? null : (
        <AppText variant="footnote" color="secondary" style={styles.extra}>
          {note}
        </AppText>
      )}
      {action === undefined ? null : (
        <View style={styles.action}>
          <Button
            label={action.label}
            variant={
              action.tone === 'soft'
                ? 'destructive-soft'
                : variant === 'critical'
                  ? 'destructive'
                  : 'secondary'
            }
            {...(action.icon === undefined
              ? {}
              : {
                  icon: (
                    <Icon
                      name={action.icon}
                      size={theme.size['icon-sm']}
                      color={
                        action.tone === 'soft' || variant !== 'critical'
                          ? theme.color.status.danger
                          : theme.color.action['on-destructive']
                      }
                    />
                  ),
                })}
            size="md"
            width="full"
            state={action.busy === true ? 'loading' : 'default'}
            onPress={action.onPress}
          />
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: theme.radius.hero,
    padding: theme.space['4'],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['3'],
    minHeight: iconPlate,
  },
  icon: {
    width: iconPlate,
    height: iconPlate,
    borderRadius: theme.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1 },
  body: { marginLeft: iconPlate + theme.space['3'], marginTop: theme.space['2.5'] },
  extra: { marginLeft: iconPlate + theme.space['3'], marginTop: theme.space['1'] },
  action: { marginTop: theme.space['3.5'], marginLeft: iconPlate + theme.space['3'] },
});
