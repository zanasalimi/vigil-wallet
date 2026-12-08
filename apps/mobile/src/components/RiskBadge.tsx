import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';

export const riskLevels = ['low', 'caution', 'high'] as const;
export type RiskLevel = (typeof riskLevels)[number];

export interface RiskBadgeProps {
  level: RiskLevel;
  /** Replaces the default wording for the level. */
  label?: string;
}

const looks: Record<RiskLevel, { label: string; glyph: string; background: string; tint: string }> =
  {
    low: {
      label: 'No warnings',
      glyph: '✓',
      background: theme.color.status['safe-bg'],
      tint: theme.color.status.safe,
    },
    caution: {
      label: 'Check first',
      glyph: '!',
      background: theme.color.status['warning-bg'],
      tint: theme.color.status.warning,
    },
    high: {
      label: 'Blocked',
      glyph: '×',
      background: theme.color.status['danger-bg'],
      tint: theme.color.status.danger,
    },
  };

/** A level shown as a glyph and a word, so it never depends on colour. */
export function RiskBadge({ level, label }: RiskBadgeProps) {
  const look = looks[level];
  const text = label ?? look.label;
  return (
    <View
      testID="risk-badge"
      accessible
      accessibilityLabel={`Risk: ${text}`}
      style={[styles.badge, { backgroundColor: look.background }]}
    >
      <AppText
        variant="footnote"
        weight="600"
        importantForAccessibility="no"
        style={{ color: look.tint }}
      >
        {look.glyph}
      </AppText>
      <AppText
        variant="footnote"
        weight="600"
        importantForAccessibility="no"
        style={{ color: look.tint }}
      >
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['1.5'],
    paddingVertical: theme.space['1'],
    paddingHorizontal: theme.space['2.5'],
    borderRadius: theme.radius.full,
  },
});
