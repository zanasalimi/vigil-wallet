import { useEffect } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  SlideInDown,
  SlideInUp,
  SlideOutDown,
  SlideOutUp,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { reducedMotionDuration, spring, theme } from '../theme';
import { AppText } from './AppText';
import { minTouchTarget, toastDurationMs } from './metrics';
import { useReducedMotion } from './useReducedMotion';

export const toastAppearances = ['capsule', 'snackbar'] as const;
export type ToastAppearance = (typeof toastAppearances)[number];

export interface ToastProps {
  visible: boolean;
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
  message,
  appearance = defaultAppearance(),
  actionLabel,
  onAction,
  onDismiss,
}: ToastProps) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!visible) return;
    AccessibilityInfo.announceForAccessibility(message);
    const timer = setTimeout(onDismiss, toastDurationMs);
    return () => {
      clearTimeout(timer);
    };
  }, [visible, message, onDismiss]);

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
      accessibilityLiveRegion="polite"
      pointerEvents="box-none"
      style={[
        styles.base,
        capsule
          ? { top: insets.top + theme.space['2'], borderRadius: theme.radius.full }
          : { bottom: insets.bottom + theme.space['4'], borderRadius: theme.radius.sm },
        { backgroundColor: theme.color.background['surface-3'] },
      ]}
    >
      <View style={styles.message}>
        <AppText variant="callout">{message}</AppText>
      </View>
      {actionLabel !== undefined && onAction !== undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onAction}
          style={styles.action}
        >
          <AppText variant="subhead" weight="600" color="primary">
            {actionLabel}
          </AppText>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  base: {
    position: 'absolute',
    left: theme.space['3'],
    right: theme.space['3'],
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['3'],
    minHeight: theme.size['button-lg'],
    paddingHorizontal: theme.space['4'],
  },
  message: { flex: 1, minWidth: 0 },
  action: {
    minHeight: minTouchTarget(),
    minWidth: minTouchTarget(),
    alignItems: 'center',
    justifyContent: 'center',
  },
});
