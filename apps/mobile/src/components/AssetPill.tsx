import { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { theme } from '../theme';
import { avatarLogos } from '../tokens/logos';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { hitSlopFor, iconButtonSize } from './metrics';
import { settle, usePressPhysics } from './motion';
import { TokenAvatar } from './TokenAvatar';

export interface AssetPillProps {
  symbol: string;
  chainId: number;
  /** The token contract, or null for the network's own coin. */
  address: string | null;
  network: string;
  /** What a screen reader says for the button. */
  label: string;
  /** The drawer it opens is showing. */
  expanded: boolean;
  onPress: () => void;
  testID?: string;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const chevronSize = 16;

/** The chosen asset and its network, as a button that opens the asset drawer. */
export function AssetPill({
  symbol,
  chainId,
  address,
  network,
  label,
  expanded,
  onPress,
  testID = 'asset-pill',
}: AssetPillProps) {
  const physics = usePressPhysics();
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.value = settle(expanded ? 1 : 0, 'smooth');
  }, [expanded, turn]);
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: `${String(turn.value * 180)}deg` }],
  }));

  return (
    <Animated.View style={[styles.anchor, physics.style]}>
      <AnimatedPressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded }}
        hitSlop={hitSlopFor(iconButtonSize)}
        onPress={() => {
          haptic('selection');
          onPress();
        }}
        onLayout={physics.onLayout}
        onPressIn={physics.pressIn}
        onPressOut={physics.pressOut}
        style={styles.pill}
      >
        <TokenAvatar
          symbol={symbol}
          size="sm"
          surface="card"
          {...avatarLogos(chainId, address, symbol)}
        />
        <AppText variant="callout" weight="600" numberOfLines={1} style={styles.name}>
          {symbol}
          <AppText variant="callout" color="tertiary">
            {`  ${network}`}
          </AppText>
        </AppText>
        <Animated.View style={chevron}>
          <Icon name="chevD" size={chevronSize} color={theme.color.text.tertiary} />
        </Animated.View>
      </AnimatedPressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  anchor: { alignSelf: 'center' },
  name: { flexShrink: 1 },
  pill: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    minHeight: theme.size['touch-min-ios'],
    paddingLeft: theme.space['1.5'],
    paddingRight: theme.space['3'],
  },
});
