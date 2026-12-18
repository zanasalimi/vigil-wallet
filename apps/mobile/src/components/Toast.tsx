import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { maxContentWidth } from '../layout/metrics';
import { shouldSwipeDismiss } from '../motion/physics';
import { reduceMotion } from '../motion/reduceMotion';
import { reducedMotionDuration, spring, theme } from '../theme';
import { AppText } from './AppText';
import { liveRegion, useAnnounceChange } from './a11y';
import { haptic } from './haptics';
import { Icon } from './Icon';
import {
  island,
  minTouchTarget,
  snackbar,
  toastExtendedDurationMs,
  toastResumeMs,
} from './metrics';
import { usePressPhysics } from './motion';
import { useScreenReaderEnabled } from './useReducedMotion';

export const toastAppearances = ['capsule', 'snackbar'] as const;
export type ToastAppearance = (typeof toastAppearances)[number];

export const toastKinds = ['success', 'warning', 'error'] as const;
export type ToastKind = (typeof toastKinds)[number];

export interface ToastProps {
  visible: boolean;
  /** Sets the haptic. An error toast is never the only place an error is shown. */
  kind?: ToastKind;
  /** Height of a tab bar the snackbar must clear, from the measured bar. */
  bottomOffset?: number;
  message: string;
  /** A small line above the message in the capsule, as the island's label above its bold line. */
  caption?: string;
  /** A 40 pt logo tile for the capsule; it takes a green check badge in place of the status disc. */
  logo?: ReactNode;
  /** A short figure at the capsule's trailing edge, such as an amount. */
  trailing?: string;
  /** Replaces the platform default, for previews. */
  appearance?: ToastAppearance;
  /** A snackbar action such as Undo. Capsules on iOS stay passive. */
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
}

function defaultAppearance(): ToastAppearance {
  return Platform.OS === 'android' ? 'snackbar' : 'capsule';
}

const kindLook = {
  success: {
    icon: 'check',
    fill: theme.color.status['safe-bg'],
    ink: theme.color.status.safe,
  },
  warning: {
    icon: 'alert',
    fill: theme.color.status['warning-bg'],
    ink: theme.color.status.warning,
  },
  error: {
    icon: 'alert',
    fill: theme.color.status['danger-bg'],
    ink: theme.color.status.danger,
  },
} as const;

const clamp01 = (value: number): number => {
  'worklet';
  return Math.min(1, Math.max(0, value));
};

export function Toast({
  visible,
  kind = 'success',
  bottomOffset = 0,
  message,
  caption,
  logo,
  trailing,
  appearance = defaultAppearance(),
  actionLabel,
  onAction,
  onDismiss,
}: ToastProps) {
  const insets = useSafeAreaInsets();
  const screenReader = useScreenReaderEnabled();
  const window = useWindowDimensions();
  const capsule = appearance === 'capsule';
  const hasAction = actionLabel !== undefined && onAction !== undefined;
  const stay = capsule
    ? theme.motion.duration['toast-capsule']
    : theme.motion.duration['toast-snackbar'];
  const duration = hasAction || screenReader ? toastExtendedDurationMs : stay;

  const [mounted, setMounted] = useState(visible);
  // A finger on the snackbar holds the countdown; letting go without a dismissal starts a short one.
  const [touching, setTouching] = useState(false);
  const [released, setReleased] = useState(false);
  const progress = useSharedValue(0);
  const slide = useSharedValue(0);

  useAnnounceChange(visible ? message : null);

  useEffect(() => {
    if (!visible) {
      const finish = (finished?: boolean) => {
        'worklet';
        if (finished === true) scheduleOnRN(setMounted, false);
      };
      progress.value = reduceMotion.value
        ? withTiming(0, { duration: reducedMotionDuration }, finish)
        : withSpring(0, spring('smooth'), finish);
      return;
    }
    setMounted(true);
    setTouching(false);
    setReleased(false);
    slide.value = 0;
    haptic(kind);
    // The island opens with a bounce and closes smoothly; the snackbar uses smooth both ways.
    progress.value = reduceMotion.value
      ? withTiming(1, { duration: reducedMotionDuration })
      : withSpring(1, spring(capsule ? 'bouncy' : 'smooth'));
  }, [visible, message]);

  useEffect(() => {
    if (!visible || touching) return;
    const timer = setTimeout(onDismiss, released ? toastResumeMs : duration);
    return () => {
      clearTimeout(timer);
    };
  }, [visible, message, duration, onDismiss, touching, released]);

  const swipe = usePanGesture({
    enabled: !capsule,
    activeOffsetX: [-10, 10],
    failOffsetY: [-24, 24],
    onBegin: () => {
      'worklet';
      scheduleOnRN(setTouching, true);
    },
    onUpdate: (event) => {
      'worklet';
      slide.value = event.translationX;
    },
    onDeactivate: (event) => {
      'worklet';
      if (shouldSwipeDismiss(event.translationX, event.velocityX)) {
        const direction = Math.sign(event.translationX || event.velocityX);
        slide.value = withSpring(direction * window.width, {
          ...spring('smooth'),
          velocity: event.velocityX,
        });
        scheduleOnRN(onDismiss);
        return;
      }
      slide.value = withSpring(0, { ...spring('bouncy'), velocity: event.velocityX });
      scheduleOnRN(setReleased, true);
    },
    onFinalize: () => {
      'worklet';
      scheduleOnRN(setTouching, false);
    },
  });

  const hasIsland = insets.top >= island.minInset;
  const openWidth = Math.min(island.open.width, window.width - island.margin * 2);

  const capsuleStyle = useAnimatedStyle(() => {
    const p = progress.value;
    if (reduceMotion.value) {
      return {
        width: openWidth,
        height: island.open.height,
        borderRadius: island.open.height / 2,
        opacity: clamp01(p),
      };
    }
    const height = island.closed.height + (island.open.height - island.closed.height) * p;
    return {
      width: island.closed.width + (openWidth - island.closed.width) * p,
      height,
      borderRadius: height / 2,
      // Without the island there is nothing to grow out of, so the pill fades up as it opens.
      opacity: hasIsland ? 1 : clamp01(p * 3),
      shadowOpacity: 0.5 * clamp01(p),
      shadowRadius: 18 * clamp01(p),
      shadowOffset: { width: 0, height: 16 * clamp01(p) },
    };
  });
  // The words arrive once the pill is half open, scaling up from .8 like the kit's delayed fade.
  const contentStyle = useAnimatedStyle(() => {
    const t = reduceMotion.value ? clamp01(progress.value) : clamp01((progress.value - 0.5) / 0.4);
    return { opacity: t, transform: [{ scale: reduceMotion.value ? 1 : 0.8 + 0.2 * t }] };
  });
  const snackbarStyle = useAnimatedStyle(() => {
    const p = progress.value;
    const away = clamp01(1 - Math.abs(slide.value) / 300);
    if (reduceMotion.value) return { opacity: clamp01(p) * away };
    return {
      opacity: clamp01(p * 1.4) * away,
      transform: [
        { translateX: slide.value },
        { translateY: (1 - p) * 30 },
        { scale: 0.96 + 0.04 * p },
      ],
    };
  });

  if (!mounted) return null;

  const look = kindLook[kind];

  return (
    <View
      testID="toast"
      {...liveRegion('polite')}
      pointerEvents="box-none"
      style={[
        styles.anchor,
        capsule
          ? { top: hasIsland ? island.top : insets.top + theme.space['2'] }
          : { bottom: insets.bottom + bottomOffset + theme.space['2'] },
      ]}
    >
      {capsule ? (
        <Animated.View
          testID="toast-body"
          pointerEvents="none"
          style={[styles.capsule, capsuleStyle]}
        >
          <Animated.View
            testID="toast-content"
            style={[styles.capsuleContent, { width: openWidth }, contentStyle]}
          >
            {logo === undefined ? (
              <View style={[styles.disc, { backgroundColor: look.fill }]}>
                <Icon name={look.icon} size={theme.size['icon-field']} color={look.ink} />
              </View>
            ) : (
              <View testID="toast-logo" style={styles.logo}>
                {logo}
                <View style={styles.badge}>
                  <Icon
                    name="check"
                    size={island.badge.glyph}
                    color={theme.color.background.island}
                  />
                </View>
              </View>
            )}
            <View style={styles.capsuleText}>
              {caption === undefined ? null : (
                <AppText
                  variant="caption"
                  color="tertiary"
                  numberOfLines={1}
                  testID="toast-caption"
                >
                  {caption}
                </AppText>
              )}
              <AppText variant="callout" weight="600" numberOfLines={caption === undefined ? 2 : 1}>
                {message}
              </AppText>
            </View>
            {trailing === undefined ? null : (
              <AppText
                variant="callout"
                weight="600"
                color="secondary"
                numberOfLines={1}
                testID="toast-trailing"
                style={styles.trailing}
              >
                {trailing}
              </AppText>
            )}
          </Animated.View>
        </Animated.View>
      ) : (
        <GestureDetector gesture={swipe}>
          <Animated.View
            testID="toast-body"
            style={[styles.snackbar, { maxWidth: maxContentWidth('sheet') }, snackbarStyle]}
          >
            <AppText variant="message" weight="500" style={styles.snackbarText}>
              {caption === undefined ? message : `${caption} ${message}`}
            </AppText>
            {hasAction ? <SnackbarAction label={actionLabel} onPress={onAction} /> : null}
          </Animated.View>
        </GestureDetector>
      )}
    </View>
  );
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

function SnackbarAction({ label, onPress }: { label: string; onPress: () => void }) {
  const physics = usePressPhysics();
  const reach = Math.max(0, minTouchTarget() - snackbar.actionHeight) / 2;
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onPressIn={physics.pressIn}
      onPressOut={physics.pressOut}
      onLayout={physics.onLayout}
      hitSlop={{ top: reach, bottom: reach }}
      style={[styles.action, { minWidth: minTouchTarget() }, physics.style]}
    >
      <AppText variant="subhead" weight="600" style={{ color: theme.color.text.link }}>
        {label}
      </AppText>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  // The anchor spans the window so the toast can centre and cap its own width.
  anchor: {
    alignItems: 'center',
    left: theme.space['3'],
    position: 'absolute',
    right: theme.space['3'],
  },
  capsule: {
    backgroundColor: theme.color.background.island,
    overflow: 'hidden',
    shadowColor: theme.color.background.island,
  },
  capsuleContent: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    height: island.open.height,
    left: 0,
    paddingHorizontal: island.padding,
    position: 'absolute',
    top: 0,
  },
  disc: {
    alignItems: 'center',
    borderRadius: island.disc / 2,
    height: island.disc,
    justifyContent: 'center',
    width: island.disc,
  },
  logo: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: island.disc,
    minWidth: island.disc,
  },
  // The ring is the island's own black, so the badge reads as cut out of the tile.
  badge: {
    alignItems: 'center',
    backgroundColor: theme.color.status.safe,
    borderColor: theme.color.background.island,
    borderRadius: (island.badge.size + island.badge.ring * 2) / 2,
    borderWidth: island.badge.ring,
    bottom: -(island.badge.offset + island.badge.ring),
    height: island.badge.size + island.badge.ring * 2,
    justifyContent: 'center',
    position: 'absolute',
    right: -(island.badge.offset + island.badge.ring),
    width: island.badge.size + island.badge.ring * 2,
  },
  trailing: { flexShrink: 0, fontVariant: ['tabular-nums'], paddingRight: theme.space['1'] },
  capsuleText: { flex: 1, minWidth: 0 },
  snackbar: {
    alignItems: 'center',
    alignSelf: 'stretch',
    backgroundColor: theme.color.background.snackbar,
    borderRadius: theme.radius.snackbar,
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: snackbar.minHeight,
    paddingLeft: theme.space['4'],
    paddingRight: theme.space['2'],
  },
  snackbarText: { flex: 1, minWidth: 0, paddingVertical: theme.space['2'] },
  action: {
    alignItems: 'center',
    borderRadius: snackbar.actionRadius,
    height: snackbar.actionHeight,
    justifyContent: 'center',
    paddingHorizontal: theme.space['3'],
  },
});
