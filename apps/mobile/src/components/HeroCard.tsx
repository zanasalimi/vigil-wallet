import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { GuardianMark } from './GuardianMark';
import type { GuardianMood } from './guardian';
import { Icon, type IconName } from './Icon';

export const heroCardTones = ['neutral', 'warning'] as const;
export type HeroCardTone = (typeof heroCardTones)[number];

export type HeroLead =
  { kind: 'eyes'; mood: GuardianMood } | { kind: 'chip'; icon: IconName; tone: 'safe' | 'danger' };

export interface HeroCardProps {
  title: string;
  subtitle: string;
  lead: HeroLead;
  tone?: HeroCardTone;
  testID?: string;
}

// The kit draws the eyes 72 wide by 40 high; the smallest guardian is 56 wide, so it is scaled up.
const eyesBox = { width: 72, height: 40 } as const;
const eyesScale = eyesBox.width / theme.size['guardian-sm'];
// The kit's icon chip is 44 across, a touch taller than the 40 token avatar.
const chipSize = 44;

/** A status card for a page: the guardian or an icon chip, a title and the line that explains it. */
export function HeroCard({ title, subtitle, lead, tone = 'neutral', testID }: HeroCardProps) {
  const warning = tone === 'warning';
  return (
    <View
      accessible
      accessibilityLabel={`${title}. ${subtitle}`}
      style={[
        styles.card,
        {
          backgroundColor: warning
            ? theme.color.status['warning-bg']
            : theme.color.background['surface-1'],
        },
      ]}
      {...(testID === undefined ? {} : { testID })}
    >
      {lead.kind === 'eyes' ? (
        <View style={styles.eyes}>
          <View style={{ transform: [{ scale: eyesScale }] }}>
            <GuardianMark
              size="sm"
              mood={lead.mood}
              decorative
              testID={testID === undefined ? 'hero-eyes' : `${testID}-eyes`}
            />
          </View>
        </View>
      ) : (
        <View
          testID={testID === undefined ? 'hero-chip' : `${testID}-chip`}
          style={[
            styles.chip,
            {
              backgroundColor:
                lead.tone === 'safe' ? theme.color.status.safe : theme.color.status.danger,
            },
          ]}
        >
          <Icon
            name={lead.icon}
            size={theme.size['icon-md']}
            color={lead.tone === 'safe' ? theme.color.text.inverse : theme.color.text.primary}
          />
        </View>
      )}
      <View style={styles.text}>
        <AppText variant="headline">{title}</AppText>
        <AppText
          variant="detail"
          color="secondary"
          style={warning ? { color: theme.color.status['warning-text'] } : undefined}
        >
          {subtitle}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    borderRadius: theme.radius.hero,
    flexDirection: 'row',
    gap: theme.space['3.5'],
    padding: theme.space['4'],
  },
  eyes: {
    alignItems: 'center',
    height: eyesBox.height,
    justifyContent: 'center',
    width: eyesBox.width,
  },
  chip: {
    alignItems: 'center',
    borderRadius: chipSize / 2,
    height: chipSize,
    justifyContent: 'center',
    width: chipSize,
  },
  text: { flex: 1, gap: theme.space['0.75'] },
});
