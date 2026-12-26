import { useEffect, useRef, type ReactNode } from 'react';
import { BackHandler, StyleSheet, useWindowDimensions } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLayout } from '../layout/useLayout';
import { registerModal } from './modalOpen';
import { OverlayProvider } from './Overlay';
import { rubber, sheetShouldClose } from '../motion/physics';
import { reduceMotion } from '../motion/reduceMotion';
import { sheetBehind } from '../motion/sheetBehind';
import { reducedMotionDuration, spring, theme } from '../theme';

const scrim = theme.opacity.scrim;
// The kit slides a sheet a little past its own height so its shadow clears the edge.
const hiddenExtra = 24;
const pullLimit = 40;
// Reduced motion rises 8 dp while it fades.
const reducedRise = 8;

export interface ModalSheetProps {
  /** Called once the sheet has left the screen; the route goes away here. */
  onClosed: () => void;
  /** Receives `dismiss`, which every way out of the screen goes through so the sheet can leave first. */
  children: (dismiss: () => void) => ReactNode;
}

/**
 * A full-height screen that opens like the kit's sheets: it rises on the smooth spring over a fading
 * scrim, and the top bar drags it away with a rubber band above rest. The system Back leaves the same way.
 */
export function ModalSheet({ onClosed, children }: ModalSheetProps) {
  const window = useWindowDimensions();
  const { top } = useLayout();
  const range = window.height + hiddenExtra;
  const offset = useSharedValue(range);
  const fade = useSharedValue(0);
  const start = useSharedValue(0);
  const leaving = useRef(false);

  useEffect(() => {
    if (reduceMotion.value) {
      offset.value = 0;
      fade.value = withTiming(1, { duration: reducedMotionDuration });
    } else {
      fade.value = 1;
      offset.value = withSpring(0, spring('smooth'));
    }
  }, []);

  useEffect(registerModal, []);

  // The screen underneath follows the sheet; it stays put when motion is reduced.
  useAnimatedReaction(
    () => (reduceMotion.value ? 0 : 1 - Math.min(1, Math.max(0, offset.value / range))),
    (open) => {
      sheetBehind.value = open;
    },
  );
  useEffect(
    () => () => {
      sheetBehind.value = 0;
    },
    [],
  );

  const dismiss = () => {
    if (leaving.current) return;
    leaving.current = true;
    const finish = (finished?: boolean) => {
      'worklet';
      if (finished === true) scheduleOnRN(onClosed);
    };
    if (reduceMotion.value) fade.value = withTiming(0, { duration: reducedMotionDuration }, finish);
    else offset.value = withSpring(range, spring('smooth'), finish);
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      dismiss();
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // Only the top bar drags: the screen below it has scrolling lists, fields and a hold-to-sign button.
  const pan = usePanGesture({
    activeOffsetY: 8,
    failOffsetX: [-24, 24],
    hitSlop: { top: 0, height: top + theme.size['touch-min-android'] + theme.space['3'] },
    onActivate: () => {
      'worklet';
      start.value = offset.value;
    },
    onUpdate: (event) => {
      'worklet';
      const raw = start.value + event.translationY;
      offset.value = raw < 0 ? rubber(raw, pullLimit) : raw;
    },
    onDeactivate: (event) => {
      'worklet';
      if (sheetShouldClose(offset.value, event.velocityY, window.height)) {
        leaving.current = true;
        offset.value = withSpring(
          range,
          { ...spring('smooth'), velocity: event.velocityY },
          (finished) => {
            if (finished === true) scheduleOnRN(onClosed);
          },
        );
        return;
      }
      offset.value = withSpring(0, { ...spring('smooth'), velocity: event.velocityY });
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({
    opacity: reduceMotion.value ? fade.value : 1,
    transform: [{ translateY: reduceMotion.value ? (1 - fade.value) * reducedRise : offset.value }],
  }));
  // The scrim is as dark as the sheet is open, so it follows the finger.
  const scrimStyle = useAnimatedStyle(() => {
    const open = reduceMotion.value
      ? fade.value
      : 1 - Math.min(1, Math.max(0, offset.value / range));
    return { opacity: open * scrim };
  });

  // The route is its own native window on iOS, so what opens from it needs a scope inside it.
  return (
    <OverlayProvider>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}
      />
      <GestureDetector gesture={pan}>
        <Animated.View
          testID="modal-sheet"
          accessibilityViewIsModal
          style={[styles.sheet, sheetStyle]}
        >
          {children(dismiss)}
        </Animated.View>
      </GestureDetector>
    </OverlayProvider>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: theme.color.background.canvas },
  sheet: { flex: 1, backgroundColor: theme.color.background.canvas },
});
