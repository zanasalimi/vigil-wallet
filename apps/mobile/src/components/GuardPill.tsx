import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { GuardianMark } from './GuardianMark';
import type { GuardianMood } from './guardian';

export const guardPillTones = ['safe', 'warning', 'danger'] as const;
export type GuardPillTone = (typeof guardPillTones)[number];

export interface GuardPillProps {
  tone?: GuardPillTone;
  label: string;
  /** Said by a screen reader in place of the label, for example "3 approvals, 1 risky". */
  description?: string;
  testID?: string;
}

const toneNames: Readonly<Record<GuardPillTone, string>> = {
  safe: 'Safe',
  warning: 'Needs a look',
  danger: 'Danger',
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
};

/** The guardian and a few words about it. The words carry the state; the tint only supports them. */
export function GuardPill({
  tone = 'safe',
  label,
  description,
  testID = 'guard-pill',
}: GuardPillProps) {
  const look = looks[tone];
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={description ?? label}
      accessibilityValue={{ text: toneNames[tone] }}
      style={[styles.pill, { backgroundColor: look.background }]}
    >
      <GuardianMark size="badge" mood={look.mood} decorative />
      <AppText variant="footnote" weight="600" style={[styles.label, { color: look.foreground }]}>
        {label}
      </AppText>
    </View>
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
