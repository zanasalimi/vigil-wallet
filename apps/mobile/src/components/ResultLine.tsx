import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { riseIn, riseOut } from '../motion/rise';
import { theme } from '../theme';
import { liveRegion, useAnnounceChange } from './a11y';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

export type ResultTone = 'info' | 'warning' | 'danger';

export interface ResultLineProps {
  tone: ResultTone;
  title: string;
  message: string;
  icon?: IconName;
  testID?: string;
}

const looks = {
  info: {
    name: 'Information',
    background: theme.color.background['surface-1'],
    title: theme.color.text.primary,
    body: theme.color.text.tertiary,
  },
  warning: {
    name: 'Warning',
    background: theme.color.background['surface-1'],
    title: theme.color.status.warning,
    body: theme.color.text.tertiary,
  },
  danger: {
    name: 'Danger',
    background: theme.color.status['danger-bg'],
    title: theme.color.status.danger,
    body: theme.color.status['danger-text'],
  },
} as const;

/**
 * What the app found out about something the person just entered, on one line under the field as
 * the kit draws it: an icon, a bold headline and the detail after it. Danger is red and is read out
 * at once; the kind is named to screen readers so colour is never the only signal.
 */
export function ResultLine({
  tone,
  title,
  message,
  icon = 'alert',
  testID = 'result-line',
}: ResultLineProps) {
  const look = looks[tone];
  const spoken = `${look.name}. ${title}. ${message}`;
  useAnnounceChange(spoken);
  const separator = /[.!?]$/.test(title) ? ' ' : ' \u00b7 ';
  return (
    <Animated.View
      testID={testID}
      entering={riseIn}
      exiting={riseOut}
      accessible
      accessibilityLabel={spoken}
      {...(tone === 'danger' ? { accessibilityRole: 'alert' as const } : {})}
      {...liveRegion(tone === 'danger' ? 'assertive' : 'polite')}
      style={[styles.container, { backgroundColor: look.background }]}
    >
      <Icon name={icon} size={theme.size['icon-field']} color={theme.color.text.primary} />
      <View style={styles.text}>
        <AppText variant="subhead" style={{ color: look.body }}>
          <AppText variant="subhead" weight="600" style={{ color: look.title }}>
            {title}
          </AppText>
          {separator}
          {message}
        </AppText>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    borderRadius: theme.radius.lg,
    flexDirection: 'row',
    gap: theme.space['3'],
    marginHorizontal: theme.space['1.5'],
    minHeight: theme.size['touch-min-ios'],
    paddingHorizontal: theme.space['3.5'],
    paddingVertical: theme.space['2.5'],
  },
  text: { flex: 1 },
});
