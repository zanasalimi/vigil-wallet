import { useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, type HostInstance } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { theme } from '../theme';
import { avatarLogos } from '../tokens/logos';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { Menu, menuWidth, type MenuAnchor, type MenuRowData } from './Menu';
import { hitSlopFor, iconButtonSize } from './metrics';
import { settle, usePressPhysics } from './motion';
import { TokenAvatar } from './TokenAvatar';

export interface AssetChoice {
  id: string;
  chainId: number;
  symbol: string;
  /** The token contract, or null for the network's own coin. */
  address: string | null;
  /** The network the asset lives on, the second line of its row. */
  network: string;
  /** What a screen reader says for the row. */
  label: string;
}

export interface AssetPillProps {
  assets: readonly AssetChoice[];
  selectedId: string;
  onSelect: (id: string) => void;
  /** Spoken as the pill's purpose, for example "Asset". */
  label: string;
  /** Names the list for a screen reader. */
  menuLabel: string;
  /** The line above the list, such as "Same address on every network". */
  heading: string;
  closeLabel: string;
  testID?: string;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const chevronSize = 16;

function Logo({ asset }: { asset: AssetChoice }) {
  return (
    <TokenAvatar
      symbol={asset.symbol}
      size="sm"
      surface="card"
      {...avatarLogos(asset.chainId, asset.address, asset.symbol)}
    />
  );
}

/** The asset at the top of Receive: its logo, name and network, and a chevron that opens the list. */
export function AssetPill({
  assets,
  selectedId,
  onSelect,
  label,
  menuLabel,
  heading,
  closeLabel,
  testID = 'asset-pill',
}: AssetPillProps) {
  const pill = useRef<HostInstance>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const { width: windowWidth } = useWindowDimensions();
  const physics = usePressPhysics();
  const turn = useSharedValue(0);
  turn.value = settle(anchor === null ? 0 : 1, 'smooth');
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: `${String(turn.value * 180)}deg` }],
  }));
  const selected = assets.find((entry) => entry.id === selectedId) ?? assets[0];
  if (selected === undefined) return null;

  // The menu is centred under the pill, as the kit places it.
  const open = () => {
    haptic('selection');
    pill.current?.measureInWindow((x, y, width, height) => {
      const left = x + width / 2 - menuWidth(windowWidth) / 2;
      setAnchor({ x: Math.max(theme.space['4'], left), y, height });
    });
  };
  const rows: MenuRowData[] = assets.map((entry) => ({
    id: entry.id,
    kind: 'wallet',
    title: entry.symbol,
    subtitle: entry.network,
    face: <Logo asset={entry} />,
    selected: entry.id === selected.id,
    label: entry.label,
  }));

  return (
    <>
      <Animated.View ref={pill} collapsable={false} style={[styles.anchor, physics.style]}>
        <AnimatedPressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${selected.symbol} on ${selected.network}`}
          accessibilityState={{ expanded: anchor !== null }}
          hitSlop={hitSlopFor(iconButtonSize)}
          onPress={open}
          onLayout={physics.onLayout}
          onPressIn={physics.pressIn}
          onPressOut={physics.pressOut}
          style={styles.pill}
        >
          <Logo asset={selected} />
          <AppText variant="callout" weight="600" numberOfLines={1} style={styles.name}>
            {selected.symbol}
            <AppText variant="callout" color="tertiary">
              {`  ${selected.network}`}
            </AppText>
          </AppText>
          <Animated.View style={chevron}>
            <Icon name="chevD" size={chevronSize} color={theme.color.text.tertiary} />
          </Animated.View>
        </AnimatedPressable>
      </Animated.View>
      <Menu
        testID={`${testID}-menu`}
        visible={anchor !== null}
        anchor={anchor}
        label={menuLabel}
        closeLabel={closeLabel}
        explainer={heading}
        rows={rows}
        onPick={onSelect}
        onClose={() => {
          setAnchor(null);
        }}
      />
    </>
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
