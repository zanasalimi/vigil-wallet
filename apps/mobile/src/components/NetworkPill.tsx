import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type HostInstance } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { popIn, popOut } from '../motion/rise';
import { theme } from '../theme';
import { avatarLogos } from '../tokens/logos';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Overlay } from './Overlay';
import { Icon } from './Icon';
import { hitSlopFor, iconButtonSize } from './metrics';
import { settle, usePressPhysics } from './motion';
import { TokenAvatar } from './TokenAvatar';

export interface NetworkChoice {
  id: number;
  name: string;
  /** The coin the network's logo is drawn from. */
  symbol: string;
}

export interface NetworkPillProps {
  networks: readonly NetworkChoice[];
  selectedId: number;
  onSelect: (id: number) => void;
  /** Spoken as the pill's purpose, for example "Network". */
  label: string;
  /** The line above the list, such as "Same address on every network". */
  heading: string;
  closeLabel: string;
  testID?: string;
}

interface Anchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The kit draws a network at 32; the shared avatar is 44, so it is shrunk to fit the pill and menu rows. */
function NetworkLogo({ network }: { network: NetworkChoice }) {
  return (
    <View style={styles.logo}>
      <TokenAvatar symbol={network.symbol} {...avatarLogos(network.id, null, network.symbol)} />
    </View>
  );
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
// The kit opens the menu 8 below the pill and centres it on the pill's column.
const gap = 8;
const menuWidth = 280;
const menuRadius = 16;
const itemHeight = 52;
const chevronSize = 16;

/** The network at the top of Receive: its logo, its name and a chevron that opens the list of networks. */
export function NetworkPill({
  networks,
  selectedId,
  onSelect,
  label,
  heading,
  closeLabel,
  testID = 'network-pill',
}: NetworkPillProps) {
  const pill = useRef<HostInstance>(null);
  const [opened, setOpened] = useState(false);
  const [anchor, setAnchor] = useState<Anchor>({ x: 0, y: 0, width: 0, height: 0 });
  const physics = usePressPhysics();
  const turn = useSharedValue(0);
  turn.value = settle(opened ? 1 : 0, 'smooth');
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: `${String(turn.value * 180)}deg` }],
  }));
  const selected = networks.find((entry) => entry.id === selectedId) ?? networks[0];
  if (selected === undefined) return null;

  // The menu fades in over 150 ms, which is longer than the measurement takes, so it never shows unplaced.
  const open = () => {
    haptic('selection');
    setOpened(true);
    pill.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
    });
  };
  const close = () => {
    setOpened(false);
  };

  return (
    <>
      <Animated.View ref={pill} collapsable={false} style={[styles.anchor, physics.style]}>
        <AnimatedPressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${selected.name}`}
          accessibilityState={{ expanded: opened }}
          hitSlop={hitSlopFor(iconButtonSize)}
          onPress={open}
          onLayout={physics.onLayout}
          onPressIn={physics.pressIn}
          onPressOut={physics.pressOut}
          style={styles.pill}
        >
          <NetworkLogo network={selected} />
          <AppText variant="callout" weight="600" numberOfLines={1}>
            {selected.name}
          </AppText>
          <Animated.View style={chevron}>
            <Icon name="chevD" size={chevronSize} color={theme.color.text.tertiary} />
          </Animated.View>
        </AnimatedPressable>
      </Animated.View>
      {opened ? (
        <Overlay onRequestClose={close}>
          <Pressable
            testID={`${testID}-scrim`}
            accessibilityRole="button"
            accessibilityLabel={closeLabel}
            onPress={close}
            style={StyleSheet.absoluteFill}
          >
            {
              <Animated.View
                testID={`${testID}-menu`}
                entering={popIn}
                exiting={popOut}
                accessibilityRole="menu"
                style={[
                  styles.menu,
                  {
                    left: anchor.x + anchor.width / 2 - menuWidth / 2,
                    top: anchor.y + anchor.height + gap,
                    transformOrigin: 'top center',
                  },
                ]}
              >
                <AppText variant="footnote" color="secondary" style={styles.heading}>
                  {heading}
                </AppText>
                {networks.map((entry) => {
                  const chosen = entry.id === selectedId;
                  return (
                    <Pressable
                      key={entry.id}
                      testID={`${testID}-${String(entry.id)}`}
                      accessibilityRole="menuitem"
                      accessibilityState={{ checked: chosen }}
                      accessibilityLabel={entry.name}
                      onPress={() => {
                        haptic('selection');
                        onSelect(entry.id);
                        close();
                      }}
                      style={styles.item}
                    >
                      <NetworkLogo network={entry} />
                      <AppText variant="callout" weight="600" numberOfLines={1} style={styles.name}>
                        {entry.name}
                      </AppText>
                      {chosen ? (
                        <Icon
                          name="check"
                          size={theme.size['icon-md']}
                          color={theme.color.status.safe}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </Animated.View>
            }
          </Pressable>
        </Overlay>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  anchor: { alignSelf: 'center' },
  pill: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    height: theme.size['touch-min-ios'],
    paddingLeft: theme.space['1.5'],
    paddingRight: theme.space['3'],
  },
  logo: {
    transform: [{ scale: 0.72 }],
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menu: {
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: menuRadius,
    paddingVertical: theme.space['2'],
    position: 'absolute',
    width: menuWidth,
  },
  heading: { paddingHorizontal: theme.space['4'], paddingVertical: theme.space['2'] },
  item: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: itemHeight,
    paddingHorizontal: theme.space['4'],
  },
  name: { flex: 1, minWidth: 0 },
});
