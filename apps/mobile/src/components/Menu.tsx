import { BlurView } from 'expo-blur';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { reduceMotion } from '../motion/reduceMotion';
import { popShape } from '../motion/rise';
import { reducedMotionDuration, spring, theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { Identicon } from './Identicon';
import { Overlay } from './Overlay';
import { identiconSizes } from './metrics';
import { settle } from './motion';
import { Skeleton } from './Skeleton';

export const menuRowKinds = ['wallet', 'vault'] as const;
export type MenuRowKind = (typeof menuRowKinds)[number];
export type MenuPlatform = 'ios' | 'android';

export interface MenuRowData {
  id: string;
  kind: MenuRowKind;
  title: string;
  /** The second line: an amount, an age or a state. Never empty: a row always says something under its name. */
  subtitle: string;
  /** A wallet row draws its identicon from this; a vault row draws the vault icon and needs none. */
  address?: string;
  /** The second line is not known yet: a skeleton stands in for it, at the line's own height. */
  loading?: boolean;
  /** Replaces the identicon or vault icon, for a row that is neither (an asset with its logo). */
  face?: ReactNode;
  selected: boolean;
  /** The whole row as a screen reader reads it. */
  label: string;
}

export interface MenuAction {
  label: string;
  hint: string;
}

export interface MenuAnchor {
  x: number;
  y: number;
  height: number;
}

export interface MenuProps {
  visible: boolean;
  anchor: MenuAnchor | null;
  /** Names the list for a screen reader: "Wallet menu". */
  label: string;
  closeLabel: string;
  rows: readonly MenuRowData[];
  /** The row pinned under the separator. */
  action?: MenuAction;
  /** A line above the rows, shown once by the screen that owns the menu. */
  explainer?: string;
  onPick: (id: string) => void;
  onAction?: () => void;
  onClose: () => void;
  platform?: MenuPlatform;
  testID?: string;
}

/** How long the menu stays after a pick so the check is seen landing. */
export const pickCloseDelayMs = 160;
const windowMargin = 8;
const gapBelowTrigger = 8;
const widthMax = 290;
// The kit blurs what is behind the menu by 30 dp on iOS; this is the same strength on the native scale.
const blurIntensity = 80;
const iosSurface = 'rgba(36, 36, 36, 0.92)';
const gutter = theme.space['4'];

const geometry = {
  ios: { rowHeight: 52, rowRadius: 18, rowPadding: theme.space['3'], radius: 24, padding: 6 },
  android: { rowHeight: 48, rowRadius: 0, rowPadding: theme.space['4'], radius: 16, padding: 8 },
} as const;

export function menuGeometry(platform: MenuPlatform) {
  return geometry[platform];
}

/** The menu is as wide as the kit draws it, or narrower on a phone that has no room for that. */
export function menuWidth(windowWidth: number): number {
  return Math.min(widthMax, windowWidth - 2 * gutter);
}

/**
 * The tallest the menu may be from where its top edge sits to above the home indicator: the rows scroll,
 * the pinned action stays.
 */
export function menuMaxHeight(windowHeight: number, menuTop: number, bottomInset: number): number {
  return Math.max(0, windowHeight - menuTop - bottomInset - windowMargin);
}

/** The kit reaches full opacity at 62 percent of the pop spring. */
const fullOpacityAt = 0.62;

/** iOS lets a person ask for opaque surfaces; the menu then keeps its solid colour and draws no blur. */
function useReduceTransparency(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceTransparencyEnabled().then((value) => {
      if (live) setReduced(value);
    });
    const subscription = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      setReduced,
    );
    return () => {
      live = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

function Check({ selected }: { selected: boolean }) {
  const shown = useSharedValue(selected ? 1 : 0);
  shown.value = settle(selected ? 1 : 0, 'bouncy');
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, shown.value)),
    transform: [{ scale: 0.4 + 0.6 * shown.value }],
  }));
  return (
    <Animated.View testID="menu-check" style={style}>
      <Icon name="check" size={theme.size['icon-md']} color={theme.color.status.safe} />
    </Animated.View>
  );
}

function Face({ row }: { row: MenuRowData }) {
  if (row.face !== undefined) return <View style={styles.faceBox}>{row.face}</View>;
  if (row.kind === 'vault' || row.address === undefined) {
    return (
      <View testID="menu-vault-face" style={styles.circle}>
        <Icon name="vault" size={18} color={theme.color.text.secondary} />
      </View>
    );
  }
  return <Identicon address={row.address} size={identiconSizes.menu} />;
}

interface RowViewProps {
  row: MenuRowData;
  platform: MenuPlatform;
  onPress: () => void;
}

function RowView({ row, platform, onPress }: RowViewProps) {
  const shape = geometry[platform];
  return (
    <View>
      <Pressable
        testID={`menu-row-${row.id}`}
        accessibilityRole="menuitem"
        accessibilityLabel={row.label}
        accessibilityState={{ checked: row.selected }}
        onPress={onPress}
        style={({ pressed }) => [
          styles.row,
          {
            minHeight: shape.rowHeight,
            borderRadius: shape.rowRadius,
            paddingHorizontal: shape.rowPadding,
          },
          pressed && styles.pressed,
        ]}
      >
        <Face row={row} />
        <View style={styles.text} importantForAccessibility="no-hide-descendants">
          <AppText
            variant="item-title"
            weight="600"
            color={row.selected ? 'primary' : 'secondary'}
            numberOfLines={1}
          >
            {row.title}
          </AppText>
          {row.loading === true ? (
            <Skeleton text="detail" ratio={0.5} radius="sm" />
          ) : (
            <AppText variant="detail" color="secondary" numberOfLines={1} style={styles.tabular}>
              {row.subtitle}
            </AppText>
          )}
        </View>
        <Check selected={row.selected} />
      </Pressable>
    </View>
  );
}

/**
 * The menu the Home pill opens, and the Receive network menu. It opens from the control that asked for
 * it, has no scrim to look at (a tap anywhere else closes it), and puts a check on the picked row before
 * it closes. The selected row is the one a screen reader lands on first.
 */
export function Menu({
  visible,
  anchor,
  label,
  closeLabel,
  rows,
  action,
  explainer,
  onPick,
  onAction,
  onClose,
  platform = Platform.OS === 'android' ? 'android' : 'ios',
  testID = 'menu',
}: MenuProps) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (closing.current !== null) clearTimeout(closing.current);
    },
    [],
  );
  const shape = geometry[platform];
  const reduceTransparency = useReduceTransparency();
  const blurred = platform === 'ios' && !reduceTransparency;

  const finishLater = () => {
    closing.current = setTimeout(onClose, pickCloseDelayMs);
  };
  const pick = (row: MenuRowData) => {
    // The check pops on its own row, so picking the row that is already chosen only closes.
    if (!row.selected) {
      haptic('selection');
      onPick(row.id);
    }
    finishLater();
  };
  const act = () => {
    onAction?.();
    finishLater();
  };
  const close = () => {
    haptic('selection');
    onClose();
  };

  const open = visible && anchor !== null;
  const [mounted, setMounted] = useState(open);
  // The parent clears the anchor as it closes; the last one keeps the panel in place while it leaves.
  const lastAnchor = useRef<MenuAnchor | null>(anchor);
  if (anchor !== null) lastAnchor.current = anchor;
  const pop = popShape(platform);
  const progress = useSharedValue(0);
  const everOpened = useRef(false);
  useEffect(() => {
    if (open) {
      everOpened.current = true;
      setMounted(true);
      if (reduceMotion.value) {
        progress.value = withTiming(1, { duration: reducedMotionDuration });
      } else {
        progress.value = withSpring(1, spring(pop.openSpring));
      }
      return;
    }
    // Nothing to leave before the first open; a stale finish would unmount the panel that is about to open.
    if (!everOpened.current) return;
    const finish = (finished?: boolean) => {
      'worklet';
      if (finished === true) scheduleOnRN(setMounted, false);
    };
    if (reduceMotion.value) {
      progress.value = withTiming(0, { duration: reducedMotionDuration }, finish);
    } else {
      progress.value = withSpring(0, spring(pop.closeSpring), finish);
    }
  }, [open, pop.openSpring, pop.closeSpring, progress]);
  const from = pop.from;
  const axis = pop.axis;
  const panelStyle = useAnimatedStyle(() => {
    const reduced = reduceMotion.value;
    const scale = from + (1 - from) * progress.value;
    return {
      opacity: reduced ? progress.value : Math.min(1, Math.max(0, progress.value / fullOpacityAt)),
      transform: reduced ? [] : [{ [axis]: scale }],
    };
  });

  const placed = lastAnchor.current;
  if (!mounted || placed === null) return null;
  const menuTop = placed.y + placed.height + gapBelowTrigger;
  return (
    <Overlay onRequestClose={onClose}>
      <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'}>
        <Pressable
          testID={`${testID}-scrim`}
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          onPress={close}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View
          testID={testID}
          accessibilityRole="menu"
          accessibilityLabel={label}
          style={[
            styles.menu,
            panelStyle,
            platform === 'android'
              ? styles.menuAndroid
              : blurred
                ? styles.menuBlurred
                : styles.menuIos,
            {
              left: placed.x,
              top: menuTop,
              width: menuWidth(window.width),
              maxHeight: menuMaxHeight(window.height, menuTop, insets.bottom),
              borderRadius: shape.radius,
              paddingVertical: shape.padding,
              paddingHorizontal: platform === 'android' ? 0 : shape.padding,
              transformOrigin: 'top left',
            },
          ]}
        >
          {blurred ? (
            <BlurView
              testID="menu-blur"
              intensity={blurIntensity}
              tint="dark"
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          {/* The tint goes over the blur, as the kit layers it. */}
          {blurred ? (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.tint]} />
          ) : null}
          {/* Taps inside the menu are the menu's own. */}
          <Pressable accessible={false} style={styles.inner}>
            {explainer === undefined ? null : (
              <AppText variant="footnote" color="tertiary" style={styles.explainer}>
                {explainer}
              </AppText>
            )}
            <ScrollView
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
              style={styles.scroll}
              bounces={false}
            >
              {rows.map((row) => (
                <RowView
                  key={row.id}
                  row={row}
                  platform={platform}
                  onPress={() => {
                    pick(row);
                  }}
                />
              ))}
            </ScrollView>
            {action === undefined ? null : (
              <>
                <View testID="menu-separator" style={styles.separator} />
                <Pressable
                  testID="menu-action"
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  accessibilityHint={action.hint}
                  onPress={act}
                  style={({ pressed }) => [
                    styles.row,
                    {
                      minHeight: shape.rowHeight,
                      borderRadius: shape.rowRadius,
                      paddingHorizontal: shape.rowPadding,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.circle}>
                    <Icon name="plus" size={18} color={theme.color.text.primary} />
                  </View>
                  <AppText variant="callout" weight="500" style={styles.text}>
                    {action.label}
                  </AppText>
                </Pressable>
              </>
            )}
          </Pressable>
        </Animated.View>
      </View>
    </Overlay>
  );
}

const styles = StyleSheet.create({
  menu: { position: 'absolute' },
  menuIos: { backgroundColor: iosSurface },
  menuBlurred: { overflow: 'hidden' },
  tint: { backgroundColor: iosSurface },
  menuAndroid: { backgroundColor: theme.color.background['surface-3'] },
  inner: { flexShrink: 1 },
  scroll: { flexGrow: 0 },
  row: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  pressed: { backgroundColor: 'rgba(255, 255, 255, 0.08)' },
  text: { flex: 1, minWidth: 0 },
  tabular: { fontVariant: ['tabular-nums'] },
  circle: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    height: identiconSizes.menu,
    justifyContent: 'center',
    width: identiconSizes.menu,
  },
  faceBox: {
    alignItems: 'center',
    height: identiconSizes.menu,
    justifyContent: 'center',
    width: identiconSizes.menu,
  },
  explainer: { paddingHorizontal: theme.space['3'], paddingVertical: theme.space['2'] },
  separator: {
    backgroundColor: theme.color.border.hairline,
    height: 1,
    marginHorizontal: theme.space['3'],
    marginVertical: theme.space['1.5'],
  },
});
