import { forwardRef, useEffect } from 'react';
import { Pressable, StyleSheet, type HostInstance } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { Identicon } from './Identicon';
import { hitSlopFor, iconButtonSize, identiconSmall } from './metrics';
import { settle, usePressPhysics } from './motion';

export interface AccountPillProps {
  name: string;
  address: string;
  /** Opens the account menu; the chevron turns while it is open. */
  onPress: () => void;
  expanded?: boolean;
  /** Spoken as the action, for example "Account menu". */
  hint: string;
  testID?: string;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const chevronSize = 16;

/** The account at the top of Home: its identicon, its name and a chevron that opens the menu. */
export const AccountPill = forwardRef<HostInstance, AccountPillProps>(function AccountPill(
  { name, address, onPress, expanded = false, hint, testID = 'account-pill' },
  ref,
) {
  const physics = usePressPhysics();
  const turn = useSharedValue(expanded ? 1 : 0);
  // Written after render: Reanimated forbids touching a shared value while React renders.
  useEffect(() => {
    turn.value = settle(expanded ? 1 : 0, 'smooth');
  }, [expanded, turn]);
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: `${String(turn.value * 180)}deg` }],
  }));
  return (
    <Animated.View ref={ref} collapsable={false} style={[styles.anchor, physics.style]}>
      <AnimatedPressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityHint={hint}
        accessibilityState={{ expanded }}
        hitSlop={hitSlopFor(iconButtonSize)}
        onPress={onPress}
        onLayout={physics.onLayout}
        onPressIn={physics.pressIn}
        onPressOut={physics.pressOut}
        style={styles.pill}
      >
        <Identicon address={address} size={identiconSmall} />
        <AppText variant="callout" weight="600" numberOfLines={1} style={styles.name}>
          {name}
        </AppText>
        <Animated.View style={chevron}>
          <Icon name="chevD" size={chevronSize} color={theme.color.text.tertiary} />
        </Animated.View>
      </AnimatedPressable>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  anchor: { maxWidth: '62%' },
  pill: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    height: iconButtonSize,
    paddingLeft: theme.space['1.5'],
    paddingRight: theme.space['3'],
  },
  name: { flexShrink: 1 },
});
