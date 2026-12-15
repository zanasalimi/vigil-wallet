import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { Icon, type IconName } from './Icon';

export const iconPlateTones = ['neutral', 'safe', 'warning', 'danger'] as const;
export type IconPlateTone = (typeof iconPlateTones)[number];

export interface IconPlateProps {
  icon: IconName;
  tone?: IconPlateTone;
  testID?: string;
}

const looks: Readonly<Record<IconPlateTone, { background: string; ink: string }>> = {
  neutral: { background: theme.color.background['surface-1'], ink: theme.color.text.primary },
  safe: { background: theme.color.status['safe-bg'], ink: theme.color.status.safe },
  warning: { background: theme.color.status['warning-bg'], ink: theme.color.status.warning },
  danger: { background: theme.color.status['danger-bg'], ink: theme.color.status.danger },
};

/** The large rounded square behind one icon on a centred step. It is decoration; the words carry the meaning. */
export function IconPlate({ icon, tone = 'neutral', testID }: IconPlateProps) {
  const look = looks[tone];
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.plate, { backgroundColor: look.background }]}
      {...(testID === undefined ? {} : { testID })}
    >
      <Icon name={icon} size={theme.size['icon-xl']} color={look.ink} />
    </View>
  );
}

const styles = StyleSheet.create({
  plate: {
    width: theme.size['icon-plate'],
    height: theme.size['icon-plate'],
    borderRadius: theme.radius.plate,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
});
