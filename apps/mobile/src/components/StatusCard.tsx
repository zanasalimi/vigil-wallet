import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Spinner';

export const statusCardTones = ['ok', 'warning', 'neutral'] as const;
export type StatusCardTone = (typeof statusCardTones)[number];

export interface StatusCardProps {
  icon: IconName;
  title: string;
  /** One line under the title, such as a date. The words carry the state, the tint only supports them. */
  subtitle: string;
  tone?: StatusCardTone;
  /** Turns the dots in the chip while something is still being waited for. */
  busy?: boolean;
  testID?: string;
}

const looks: Readonly<Record<StatusCardTone, { chip: string; ink: string; surface: string }>> = {
  ok: {
    chip: theme.color.status.safe,
    ink: theme.color.text.inverse,
    surface: theme.color.background['surface-1'],
  },
  warning: {
    chip: theme.color.status.warning,
    ink: theme.color.text.inverse,
    surface: theme.color.status['warning-bg'],
  },
  neutral: {
    chip: theme.color.background['surface-3'],
    ink: theme.color.text.primary,
    surface: theme.color.background['surface-1'],
  },
};

/** The kit's status card: an icon chip, a word and a line under it, read out as one item. */
export function StatusCard({
  icon,
  title,
  subtitle,
  tone = 'neutral',
  busy = false,
  testID,
}: StatusCardProps) {
  const look = looks[tone];
  return (
    <View
      accessible
      accessibilityLabel={`${title}. ${subtitle}`}
      style={[styles.card, { backgroundColor: look.surface }]}
      {...(testID === undefined ? {} : { testID })}
    >
      <View style={[styles.chip, { backgroundColor: look.chip }]}>
        {busy ? (
          <Spinner color={look.ink} />
        ) : (
          <Icon name={icon} size={theme.size['icon-md']} color={look.ink} />
        )}
      </View>
      <View style={styles.text}>
        <AppText variant="headline">{title}</AppText>
        <AppText variant="footnote" color="secondary">
          {subtitle}
        </AppText>
      </View>
    </View>
  );
}

const chipSize = theme.size['avatar-token'];

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['4'],
    padding: theme.space['4'],
    borderRadius: theme.radius.hero,
  },
  chip: {
    width: chipSize,
    height: chipSize,
    borderRadius: chipSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: theme.space['1'] },
});
