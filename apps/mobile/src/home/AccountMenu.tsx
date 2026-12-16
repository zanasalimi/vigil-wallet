import { useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View, type HostInstance } from 'react-native';
import Animated from 'react-native-reanimated';

import { AccountPill } from '../components/AccountPill';
import { AppText } from '../components/AppText';
import { haptic } from '../components/haptics';
import { Icon } from '../components/Icon';
import { Identicon } from '../components/Identicon';
import { identiconSmall } from '../components/metrics';
import { homeCopy } from '../copy/home';
import { popIn, popOut } from '../motion/rise';
import { theme } from '../theme';

export interface AccountMenuProps {
  name: string;
  address: string;
}

interface Anchor {
  x: number;
  y: number;
  height: number;
}

// The kit opens the menu 8 below the pill, flush with its left edge.
const gap = 8;
const menuWidth = 290;
const menuRadius = 16;
const itemHeight = 48;

/** The account pill and the small menu under it. */
export function AccountMenu({ name, address }: AccountMenuProps) {
  const pill = useRef<HostInstance>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);

  const open = () => {
    pill.current?.measureInWindow((x, y, _width, height) => {
      haptic('selection');
      setAnchor({ x, y, height });
    });
  };
  const close = () => {
    setAnchor(null);
  };

  return (
    <>
      <AccountPill
        ref={pill}
        name={name}
        address={address}
        expanded={anchor !== null}
        hint={homeCopy.accountMenu}
        onPress={open}
      />
      <Modal
        visible={anchor !== null}
        transparent
        animationType="none"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={close}
      >
        <Pressable
          testID="account-menu-scrim"
          accessibilityRole="button"
          accessibilityLabel={homeCopy.closeMenu}
          onPress={close}
          style={StyleSheet.absoluteFill}
        >
          {anchor === null ? null : (
            <Animated.View
              testID="account-menu"
              entering={popIn}
              exiting={popOut}
              accessibilityRole="menu"
              style={[
                styles.menu,
                {
                  left: anchor.x,
                  top: anchor.y + anchor.height + gap,
                  transformOrigin: 'top left',
                },
              ]}
            >
              <View
                accessible
                accessibilityRole="menuitem"
                accessibilityState={{ checked: true }}
                accessibilityLabel={`${name}, ${address}`}
                style={styles.item}
              >
                <Identicon address={address} size={identiconSmall} />
                <View style={styles.text}>
                  <AppText variant="callout" weight="600" numberOfLines={1}>
                    {name}
                  </AppText>
                  <AppText variant="footnote" color="secondary" numberOfLines={1}>
                    {`${address.slice(0, 6)}\u2026${address.slice(-4)}`}
                  </AppText>
                </View>
                <Icon name="check" size={theme.size['icon-md']} color={theme.color.status.safe} />
              </View>
            </Animated.View>
          )}
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  menu: {
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: menuRadius,
    paddingVertical: theme.space['2'],
    position: 'absolute',
    width: menuWidth,
  },
  item: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: itemHeight,
    paddingHorizontal: theme.space['4'],
  },
  text: { flex: 1, minWidth: 0 },
});
