import { forwardRef, useEffect } from 'react';
import { Pressable, StyleSheet, View, type HostInstance } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { walletCopy } from '../copy/wallets';
import { theme } from '../theme';
import { Icon } from './Icon';
import { Identicon } from './Identicon';
import { MorphText } from './MorphText';
import { hitSlopFor, iconButtonSize, identiconSmall } from './metrics';
import { settle, usePressPhysics } from './motion';

export interface AccountPillProps {
  name: string;
  /** The identicon is drawn from it. Null for a vault, which is drawn with the vault icon. */
  address: string | null;
  /** Opens the wallet menu; the chevron turns while it is open. */
  onPress: () => void;
  expanded?: boolean;
  /** Spoken as the action, for example "Wallet menu". */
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
  // A new wallet's identicon turns in from half size, a quarter turn back, on `bouncy`, as the kit draws it.
  const arrive = useSharedValue(1);
  const face = useAnimatedStyle(() => ({
    transform: [
      { scale: 0.5 + 0.5 * arrive.value },
      { rotate: `${String((1 - arrive.value) * -90)}deg` },
    ],
  }));
  useEffect(() => {
    arrive.value = 0;
    arrive.value = settle(1, 'bouncy');
  }, [address, arrive]);
  return (
    <Animated.View ref={ref} collapsable={false} style={[styles.anchor, physics.style]}>
      <AnimatedPressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={walletCopy.menu.switchWallet(name)}
        accessibilityHint={hint}
        accessibilityState={{ expanded }}
        hitSlop={hitSlopFor(iconButtonSize)}
        onPress={onPress}
        onLayout={physics.onLayout}
        onPressIn={physics.pressIn}
        onPressOut={physics.pressOut}
        style={styles.pill}
      >
        <Animated.View style={face}>
          {address === null ? (
            <View testID="pill-vault-face" style={styles.vault}>
              <Icon name="vault" size={18} color={theme.color.text.secondary} />
            </View>
          ) : (
            <Identicon address={address} size={identiconSmall} />
          )}
        </Animated.View>
        <MorphText kind="name" variant="subhead" weight="600" numberOfLines={1} style={styles.name}>
          {name}
        </MorphText>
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
  vault: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: theme.radius.full,
    height: identiconSmall,
    justifyContent: 'center',
    width: identiconSmall,
  },
});
