import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon, type IconName } from './Icon';
import { minTouchTarget } from './metrics';
import { usePressPhysics } from './motion';

export interface OptionRowProps {
  title: string;
  subtitle: string;
  icon: IconName;
  onPress: () => void;
  testID?: string;
}

/** A choice that goes straight on when tapped, drawn with a chevron instead of a radio. */
export function OptionRow({
  title,
  subtitle,
  icon,
  onPress,
  testID = 'option-row',
}: OptionRowProps) {
  const press = usePressPhysics({ soft: true });
  return (
    <Animated.View style={press.style} onLayout={press.onLayout}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${subtitle}`}
        onPress={() => {
          haptic('selection');
          onPress();
        }}
        onPressIn={press.pressIn}
        onPressOut={press.pressOut}
        style={styles.row}
      >
        <View style={styles.icon}>
          <Icon name={icon} size={theme.size['icon-md']} color={theme.color.text.primary} />
        </View>
        <View style={styles.text}>
          <AppText variant="headline">{title}</AppText>
          <AppText variant="footnote" color="secondary">
            {subtitle}
          </AppText>
        </View>
        <Icon name="chevR" size={theme.size['icon-sm']} color={theme.color.text.tertiary} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.hero,
    flexDirection: 'row',
    gap: theme.space['3.5'],
    minHeight: minTouchTarget(),
    padding: theme.space['4.5'],
  },
  icon: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: theme.radius.sm,
    height: theme.size['touch-min-ios'],
    justifyContent: 'center',
    width: theme.size['touch-min-ios'],
  },
  text: { flex: 1, gap: theme.space['1'] },
});
