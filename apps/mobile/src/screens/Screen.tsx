import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { AppText } from '../components/AppText';
import { IconButton } from '../components/IconButton';
import { componentCopy } from '../copy/components';
import { footerInset } from '../layout/metrics';
import { useLayout } from '../layout/useLayout';
import { reduceMotion } from '../motion/reduceMotion';
import { theme } from '../theme';

// Past this much scroll the large title has moved under the bar, so the bar takes over.
export const largeTitleCollapseAt = 32;
const crossFadeMs = 160;
// How far content dissolves into the canvas under the collapsed bar, so a line is never sliced flat.
const edgeFadeHeight = theme.space['6'];

const ScrollOffsetContext = createContext<SharedValue<number> | null>(null);

/** The scroll offset a `ScreenScroll` reports, or null when the screen has no large title. */
export function useScreenScrollOffset(): SharedValue<number> | null {
  return useContext(ScrollOffsetContext);
}

interface LargeTitleSlot {
  /** The title, drawn without side padding because the scroll view's own gutter already insets it. */
  node: ReactNode;
  claim: (claimed: boolean) => void;
}

const LargeTitleContext = createContext<LargeTitleSlot | null>(null);

/**
 * The large title as the first thing inside a scroll view, or null when the screen has none. The
 * title scrolls away with the content, as in the kit, so no empty band is left where it was and the
 * list is never cut off under it. Taking the slot stops the screen drawing the title itself.
 */
export function useLargeTitle(): ReactNode {
  const slot = useContext(LargeTitleContext);
  const claim = slot?.claim;
  useLayoutEffect(() => {
    if (claim === undefined) return undefined;
    claim(true);
    return () => {
      claim(false);
    };
  }, [claim]);
  return slot?.node ?? null;
}

export interface ScreenProps {
  title?: string;
  /** Replaces the plain bar title, for a logo beside the name. `title` still names the page. */
  titleNode?: ReactNode;
  onBack?: () => void;
  /** A screen that opens over the others leaves with Close, as the design shows; the rest go Back. */
  leading?: 'back' | 'close';
  trailing?: ReactNode;
  /** Fills the left of the bar when there is no back button, for example a status badge. */
  start?: ReactNode;
  /** Sits in the middle of the bar on a large-title screen, as the kit's status pill does. */
  barCentre?: ReactNode;
  /** Insets the content by the screen gutter, for a screen whose own scroll view does not. */
  padded?: boolean;
  /** `large` puts the title big and left-aligned under the bar, as the design system does for lists. */
  heading?: 'bar' | 'large';
  /** For a large title with nothing in the bar: the kit sets Settings 4 closer to the top than a bar with buttons. */
  emptyBar?: boolean;
  /** Pinned under the content, above the home indicator and the keyboard. */
  footer?: ReactNode;
  /** Least space between the footer's button and the bottom edge, for a page the kit sets lower than the gutter. */
  footerClearance?: number;
  children: ReactNode;
}

/**
 * Safe-area shell shared by every wallet screen. Edge-to-edge on Android, notch-aware on iOS. The
 * page starts at `useLayout().top`, so no header sits against the status bar on any device.
 */
export function Screen({
  title,
  titleNode,
  onBack,
  leading = 'back',
  trailing,
  start,
  barCentre,
  padded = false,
  heading = 'bar',
  emptyBar = false,
  footer,
  footerClearance,
  children,
}: ScreenProps) {
  const { side, column, insets, top, compactHeight } = useLayout();
  const large = heading === 'large' && title !== undefined;
  const offset = useSharedValue(0);
  const collapsed = useDerivedValue(() => {
    const target = offset.value > largeTitleCollapseAt ? 1 : 0;
    return reduceMotion.value ? target : withTiming(target, { duration: crossFadeMs });
  });
  const [claimed, setClaimed] = useState(false);
  const [barHeight, setBarHeight] = useState<number>(
    theme.size['touch-min-android'] + theme.space['3'],
  );
  const barTitle = useAnimatedStyle(() => ({ opacity: collapsed.value }));
  const bigTitle = useAnimatedStyle(() => ({ opacity: 1 - collapsed.value }));
  const edgeFade = useAnimatedStyle(() => ({ opacity: collapsed.value }));
  const largeTitleNode = (gutter: boolean) => (
    <Animated.View style={bigTitle}>
      <AppText
        variant={compactHeight ? 'page-title-sm' : 'page-title'}
        accessibilityRole="header"
        style={[
          styles.largeTitle,
          gutter ? styles.largeTitleGutter : null,
          compactHeight ? styles.largeTitleCompact : null,
        ]}
      >
        {title}
      </AppText>
    </Animated.View>
  );
  const slot: LargeTitleSlot = { node: largeTitleNode(false), claim: setClaimed };
  return (
    <View testID="screen" style={[styles.screen, { paddingTop: top }]}>
      {/* Edge-to-edge drawing stops Android resizing the window for the keyboard, so both
          platforms lift the pinned footer themselves. */}
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <View
          style={[
            styles.column,
            { maxWidth: column, paddingHorizontal: side - theme.space['screen-gutter'] },
          ]}
        >
          {title === undefined && onBack === undefined ? null : (
            <View
              testID="screen-header"
              onLayout={(event) => {
                setBarHeight(event.nativeEvent.layout.height);
              }}
              style={[styles.header, emptyBar ? styles.emptyHeader : null]}
            >
              <View style={styles.side}>
                {onBack === undefined ? (
                  start
                ) : (
                  <IconButton
                    icon={leading}
                    label={leading === 'close' ? componentCopy.close : componentCopy.back}
                    onPress={onBack}
                    testID="nav-back"
                  />
                )}
              </View>
              {large && barCentre !== undefined ? (
                <View style={[styles.title, styles.centre]}>
                  <View testID="bar-centre" style={styles.centreSlot}>
                    {barCentre}
                  </View>
                </View>
              ) : large ? (
                <Animated.View
                  testID="bar-title"
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={[styles.title, barTitle]}
                >
                  <AppText variant="headline" numberOfLines={2} style={styles.centred}>
                    {title}
                  </AppText>
                </Animated.View>
              ) : titleNode !== undefined ? (
                <View
                  accessible
                  accessibilityRole="header"
                  accessibilityLabel={title}
                  style={[styles.title, styles.centre]}
                >
                  {titleNode}
                </View>
              ) : (
                <AppText
                  variant="headline"
                  accessibilityRole="header"
                  numberOfLines={2}
                  style={[styles.title, styles.centred]}
                >
                  {title}
                </AppText>
              )}
              <View style={[styles.side, styles.trailingSide]}>{trailing}</View>
            </View>
          )}
          {large && !claimed ? largeTitleNode(true) : null}
          <ScrollOffsetContext value={large ? offset : null}>
            <LargeTitleContext value={large ? slot : null}>
              {padded ? (
                <View testID="screen-content" style={styles.padded}>
                  {children}
                </View>
              ) : (
                children
              )}
            </LargeTitleContext>
          </ScrollOffsetContext>
          {large ? (
            <Animated.View
              testID="screen-edge-fade"
              pointerEvents="none"
              importantForAccessibility="no-hide-descendants"
              style={[styles.edgeFade, { top: barHeight }, edgeFade]}
            >
              <Svg width="100%" height="100%">
                <Defs>
                  <LinearGradient id="screen-edge-fade" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={theme.color.background.canvas} stopOpacity="1" />
                    <Stop offset="1" stopColor={theme.color.background.canvas} stopOpacity="0" />
                  </LinearGradient>
                </Defs>
                <Rect width="100%" height="100%" fill="url(#screen-edge-fade)" />
              </Svg>
            </Animated.View>
          ) : null}
          {footer === undefined ? null : (
            <View
              testID="screen-footer"
              style={[
                styles.footer,
                { paddingBottom: footerInset(insets.bottom, footerClearance) },
              ]}
            >
              {footer}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.color.background.canvas },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space['screen-gutter'],
    minHeight: theme.size['touch-min-android'] + theme.space['3'],
  },
  emptyHeader: { minHeight: theme.size['touch-min-android'] + theme.space['2'] },
  // A minimum, not a fixed width: a text button such as Lock must never be cut to fit.
  side: { minWidth: theme.size['touch-min-android'], alignItems: 'flex-start' },
  trailingSide: { alignItems: 'flex-end' },
  spacer: { flex: 1 },
  title: { flex: 1 },
  centred: { textAlign: 'center' },
  centre: { alignItems: 'center' },
  // A pill aligns itself to the start, which would override the centring of its parent.
  centreSlot: { alignSelf: 'center', maxWidth: '100%' },
  fill: { flex: 1 },
  // Sits just under the bar, over the first content row.
  edgeFade: {
    height: edgeFadeHeight,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  padded: { flex: 1, paddingHorizontal: theme.space['screen-gutter'] },
  column: { alignSelf: 'center', flex: 1, width: '100%' },
  footer: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingTop: theme.space['3'],
  },
  // The kit sets the page title 6 under the bar and 14 above the content.
  largeTitleCompact: { paddingBottom: theme.space['2.5'], paddingTop: theme.space['0.5'] },
  largeTitle: {
    paddingBottom: theme.space['3.5'],
    paddingTop: theme.space['1.5'],
  },
  largeTitleGutter: { paddingHorizontal: theme.space['screen-gutter'] },
});
