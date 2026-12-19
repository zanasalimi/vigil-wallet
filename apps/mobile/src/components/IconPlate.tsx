import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { Icon, type IconName } from './Icon';

export const iconPlateTones = ['neutral', 'safe', 'warning', 'danger'] as const;
export type IconPlateTone = (typeof iconPlateTones)[number];

export interface IconPlateProps {
  icon: IconName;
  tone?: IconPlateTone;
  /** Strikes the icon through, as the kit does for something that is switched off. */
  crossed?: boolean;
  /** The kit's smaller plate for a short window. */
  compact?: boolean;
  testID?: string;
}

const looks: Readonly<Record<IconPlateTone, { background: string; ink: string }>> = {
  neutral: { background: theme.color.background['surface-1'], ink: theme.color.text.primary },
  safe: { background: theme.color.status['safe-bg'], ink: theme.color.status.safe },
  warning: { background: theme.color.status['warning-bg'], ink: theme.color.status.warning },
  danger: { background: theme.color.status['danger-bg'], ink: theme.color.status.danger },
};

/** The large rounded square behind one icon on a centred step. It is decoration; the words carry the meaning. */
export function IconPlate({
  icon,
  tone = 'neutral',
  crossed = false,
  compact = false,
  testID,
}: IconPlateProps) {
  const look = looks[tone];
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.plate,
        {
          backgroundColor: look.background,
          ...(compact ? compactPlate : null),
        },
      ]}
      {...(testID === undefined ? {} : { testID })}
    >
      <Icon name={icon} size={theme.size['icon-xl']} color={look.ink} />
      {crossed ? (
        // The halo is the plate colour, so the slash cuts a clean gap through the icon.
        <View testID="icon-plate-slash" style={[styles.halo, { backgroundColor: look.background }]}>
          <View style={[styles.slash, { backgroundColor: look.ink }]} />
        </View>
      ) : null}
    </View>
  );
}

// On a short window the kit shrinks the plate to 96 and rounds it to 32; the icon stays 56.
const compactPlate = {
  width: theme.size['icon-plate'] - theme.space['4'],
  height: theme.size['icon-plate'] - theme.space['4'],
  borderRadius: theme.radius.plate - theme.space['1'],
};

// The kit draws the slash 70 long and 3 thick with a 3 halo, on a 112 plate.
const slashLength = (theme.size['icon-plate'] * 5) / 8;
const slashThickness = 3;

const styles = StyleSheet.create({
  plate: {
    width: theme.size['icon-plate'],
    height: theme.size['icon-plate'],
    borderRadius: theme.radius.plate,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  halo: {
    position: 'absolute',
    width: slashLength + slashThickness * 2,
    height: slashThickness * 3,
    borderRadius: slashThickness * 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ rotate: '-45deg' }],
  },
  slash: { width: slashLength, height: slashThickness, borderRadius: slashThickness / 2 },
});
