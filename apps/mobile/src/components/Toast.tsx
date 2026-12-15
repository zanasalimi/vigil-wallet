import { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  SlideInDown,
  SlideInUp,
  SlideOutDown,
  SlideOutUp,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { maxContentWidth } from '../layout/metrics';
import { shouldSwipeDismiss } from '../motion/physics';

import { reducedMotionDuration, spring, theme } from '../theme';
import { AppText } from './AppText';
import { liveRegion, useAnnounceChange } from './a11y';
import { haptic } from './haptics';
import { minTouchTarget, toastDurationMs, toastExtendedDurationMs } from './metrics';
import { useReducedMotion, useScreenReaderEnabled } from './useReducedMotion';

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

export function Toast({
  visible,
  kind = 'success',
  bottomOffset = 0,
  message,
  appearance = defaultAppearance(),
  actionLabel,
  onAction,
  onDismiss,
}: ToastProps) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const screenReader = useScreenReaderEnabled();
  const hasAction = actionLabel !== undefined && onAction !== undefined;
  const duration = hasAction || screenReader ? toastExtendedDurationMs : toastDurationMs;

  const window = useWindowDimensions();
  const slide = useSharedValue(0);
  const dismissAt = useSharedValue(false);

  useAnnounceChange(visible ? message : null);
  useEffect(() => {
    if (!visible) return;
    slide.value = 0;
    dismissAt.value = false;
    haptic(kind);
  }, [visible, message]);
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(onDismiss, duration);
    return () => {
      clearTimeout(timer);
    };
  }, [visible, message, duration, onDismiss]);

  const swipe = usePanGesture({
    activeOffsetX: [-10, 10],
    failOffsetY: [-24, 24],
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
    },
  });
  const swipeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, 1 - Math.abs(slide.value) / 300)),
    transform: [{ translateX: slide.value }],
  }));

  if (!visible) return null;

  const bouncy = spring('bouncy');
  const capsule = appearance === 'capsule';
  // Toasts drop from the top on iOS and rise from the bottom on Android (motion.md).
  const entering = reduced
    ? FadeIn.duration(reducedMotionDuration)
    : (capsule ? SlideInUp : SlideInDown)
        .springify()
        .stiffness(bouncy.stiffness)
        .damping(bouncy.damping);
  const exiting = reduced
    ? FadeOut.duration(reducedMotionDuration)
    : (capsule ? SlideOutUp : SlideOutDown)
        .springify()
        .stiffness(bouncy.stiffness)
        .damping(bouncy.damping);

  return (
    <Animated.View
      testID="toast"
      entering={entering}
      exiting={exiting}
      {...liveRegion('polite')}
      pointerEvents="box-none"
      style={[
        styles.anchor,
        capsule
          ? { top: insets.top + theme.space['2'] }
          : { bottom: insets.bottom + bottomOffset + theme.space['2'] },
      ]}
    >
      <GestureDetector gesture={swipe}>
        <Animated.View
          testID="toast-body"
          style={[
            styles.base,
            {
              maxWidth: maxContentWidth('sheet'),
              borderRadius: capsule ? theme.radius.full : theme.radius.sm,
              backgroundColor: theme.color.background['surface-3'],
            },
            swipeStyle,
          ]}
        >
          <View style={styles.message}>
            <AppText variant="callout">{message}</AppText>
          </View>
          {hasAction ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={actionLabel}
              onPress={onAction}
              style={[styles.action, { minHeight: minTouchTarget(), minWidth: minTouchTarget() }]}
            >
              <AppText variant="subhead" weight="600" color="primary">
                {actionLabel}
              </AppText>
            </Pressable>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </Animated.View>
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
  base: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['button-lg'],
    paddingHorizontal: theme.space['4'],
  },
  message: { flexShrink: 1, minWidth: 0 },
  action: { alignItems: 'center', justifyContent: 'center' },
});
