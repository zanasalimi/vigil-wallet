import { Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { GuardianMark } from './GuardianMark';
import type { GuardianMood } from './guardian';

export const guardPillTones = ['safe', 'warning', 'danger', 'neutral', 'asleep'] as const;
export type GuardPillTone = (typeof guardPillTones)[number];

export interface GuardPillProps {
  tone?: GuardPillTone;
  label: string;
  /** Said by a screen reader in place of the label, for example "3 approvals, 1 risky". */
  description?: string;
  /** Makes the pill a button, for example to open Settings > Protection. */
  onPress?: () => void;
  testID?: string;
}

const toneNames: Readonly<Record<GuardPillTone, string>> = {
  safe: 'Safe',
  warning: 'Needs a look',
  danger: 'Danger',
  neutral: 'Checking',
  asleep: 'Offline',
};

const looks: Readonly<
  Record<GuardPillTone, { mood: GuardianMood; background: string; foreground: string }>
> = {
  safe: {
    mood: 'happy',
    background: theme.color.status['safe-bg'],
    foreground: theme.color.status.safe,
  },
  warning: {
    mood: 'warn',
    background: theme.color.status['warning-bg'],
    foreground: theme.color.status.warning,
  },
  danger: {
    mood: 'alarm',
    background: theme.color.status['danger-bg'],
    foreground: theme.color.status.danger,
  },
  neutral: {
    mood: 'scan',
    background: theme.color.background['surface-2'],
    foreground: theme.color.text.secondary,
  },
  asleep: {
    mood: 'sleep',
    background: theme.color.background['surface-2'],
    foreground: theme.color.status.asleep,
  },
};

/** The guardian and a few words about it. The words carry the state; the tint only supports them. */
export function GuardPill({
  tone = 'safe',
  label,
  description,
  onPress,
  testID = 'guard-pill',
}: GuardPillProps) {
  const look = looks[tone];
  const content = (
    <>
      <GuardianMark size="badge" mood={look.mood} decorative />
      <AppText variant="footnote" weight="600" style={[styles.label, { color: look.foreground }]}>
        {label}
      </AppText>
    </>
  );
  const common = {
    testID,
    accessible: true,
    accessibilityLabel: description ?? label,
    accessibilityValue: { text: toneNames[tone] },
  } as const;
  if (onPress === undefined) {
    return (
      <View {...common} style={[styles.pill, { backgroundColor: look.background }]}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      {...common}
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.pill, { backgroundColor: look.background }]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  label: { flexShrink: 1 },
  pill: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    minHeight: theme.size['guard-pill'],
    paddingLeft: theme.space['2'],
    paddingRight: theme.space['3'],
  },
});
