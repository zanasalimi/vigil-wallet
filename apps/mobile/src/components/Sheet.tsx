import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type HostInstance,
} from 'react-native';
import Animated, {
  FadeIn,
  SlideInRight,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { reducedMotionDuration, spring, theme } from '../theme';
import { AppText } from './AppText';
import { useFocusOnChange } from './a11y';
import {
  minTouchTarget,
  sheetDismissFraction,
  sheetFlingVelocity,
  sheetMediumFraction,
} from './metrics';
import { settle } from './motion';
import { useReducedMotion } from './useReducedMotion';

export const sheetDetents = ['content', 'medium', 'large'] as const;
export type SheetDetent = (typeof sheetDetents)[number];

export interface SheetProps {
  visible: boolean;
  title: string;
  onDismiss: () => void;
  children: ReactNode;
  /** Pinned to the bottom, above the safe area. */
  actions?: ReactNode;
  detent?: SheetDetent;
  /** Changing the step slides the new content in from the right. */
  step?: number;
  testID?: string;
}

/** True when a downward drag or fling should close the sheet instead of springing it back. */
export function sheetDismissed(dragY: number, velocityY: number, sheetHeight: number): boolean {
  return dragY >= sheetHeight * sheetDismissFraction || velocityY >= sheetFlingVelocity;
}

export function Sheet({
  visible,
  title: titleProp,
  onDismiss,
  children: childrenProp,
  actions: actionsProp,
  detent = 'content',
  step = 0,
  testID = 'sheet',
}: SheetProps) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  const travel = useSharedValue(window.height);
  const sheetHeight = useRef(window.height);
  const titleRef = useRef<HostInstance>(null);
  // The parent often clears its content the moment it closes the sheet. Keeping the last
  // open content stops the title and body flashing empty during the slide out.
  const shown = useRef({ title: titleProp, children: childrenProp, actions: actionsProp });
  if (visible) shown.current = { title: titleProp, children: childrenProp, actions: actionsProp };
  const { title, children, actions } = shown.current;
  // A new step inside an open sheet changes the title, and the reader should start there.
  useFocusOnChange(titleRef, visible ? `${String(step)}|${title}` : null);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      drag.value = 0;
      progress.value = settle(1, 'smooth', reduced);
      return;
    }
    const finish = (finished?: boolean) => {
      'worklet';
      if (finished === true) scheduleOnRN(setMounted, false);
    };
    progress.value = reduced
      ? withTiming(0, { duration: reducedMotionDuration }, finish)
      : withSpring(0, spring('smooth'), finish);
  }, [visible, reduced, progress, drag]);

  const sheetStyle = useAnimatedStyle(() => ({
    // Reduced motion fades the sheet in place instead of sliding it.
    opacity: reduced ? progress.value : 1,
    transform: [
      { translateY: reduced ? drag.value : (1 - progress.value) * travel.value + drag.value },
    ],
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: progress.value * theme.opacity.scrim,
  }));

  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          gesture.dy > 0 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_event, gesture) => {
          drag.value = Math.max(0, gesture.dy);
        },
        onPanResponderRelease: (_event, gesture) => {
          if (sheetDismissed(gesture.dy, gesture.vy, sheetHeight.current)) {
            onDismiss();
            return;
          }
          drag.value = settle(0, 'bouncy', reduced);
        },
        onPanResponderTerminate: () => {
          drag.value = settle(0, 'bouncy', reduced);
        },
      }),
    [drag, onDismiss, reduced],
  );

  if (!mounted) return null;

  const fixedHeight =
    detent === 'medium'
      ? window.height * sheetMediumFraction
      : detent === 'large'
        ? window.height - insets.top - theme.space['2']
        : undefined;

  const entering = reduced
    ? FadeIn.duration(reducedMotionDuration)
    : SlideInRight.springify()
        .stiffness(spring('smooth').stiffness)
        .damping(spring('smooth').damping);

  return (
    <Modal
      testID="sheet-modal"
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onDismiss}
    >
      {/* Padding on both platforms. With `height` the view shrinks, measures no overlap with
          the keyboard any more, grows back and shrinks again, so the sheet jumps up and down. */}
      <KeyboardAvoidingView testID="sheet-keyboard-avoider" behavior="padding" style={styles.fill}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme.color.background.canvas },
            scrimStyle,
          ]}
        >
          <Pressable
            testID="sheet-scrim"
            accessible={false}
            onPress={onDismiss}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
        <Animated.View
          testID={testID}
          accessibilityViewIsModal
          onAccessibilityEscape={onDismiss}
          onLayout={(event) => {
            sheetHeight.current = event.nativeEvent.layout.height;
            travel.value = event.nativeEvent.layout.height;
          }}
          style={[
            styles.sheet,
            {
              backgroundColor: theme.color.background.sheet,
              borderTopLeftRadius: theme.radius.xl,
              borderTopRightRadius: theme.radius.xl,
            },
            fixedHeight === undefined ? null : { height: fixedHeight },
            sheetStyle,
          ]}
        >
          <View {...pan.panHandlers}>
            <Pressable
              testID="sheet-handle"
              accessibilityRole="button"
              accessibilityLabel="Close"
              accessibilityHint="Closes this sheet"
              onPress={onDismiss}
              style={styles.handleArea}
            >
              <View
                testID="sheet-handle-bar"
                style={{
                  width: theme.size['sheet-handle-width'],
                  height: theme.size['sheet-handle-height'],
                  borderRadius: theme.size['sheet-handle-height'] / 2,
                  backgroundColor: theme.color.background['surface-4'],
                }}
              />
            </Pressable>
            <View style={styles.header}>
              <View ref={titleRef} accessible accessibilityRole="header" accessibilityLabel={title}>
                <AppText variant="title-3" importantForAccessibility="no">
                  {title}
                </AppText>
              </View>
            </View>
          </View>
          <Animated.View key={step} {...(step === 0 ? {} : { entering })} style={styles.body}>
            <ScrollView
              testID="sheet-scroll"
              contentContainerStyle={styles.scroll}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>
          </Animated.View>
          {actions === undefined ? null : (
            <View
              testID="sheet-actions"
              style={[styles.actions, { paddingBottom: insets.bottom + theme.space['4'] }]}
            >
              {actions}
            </View>
          )}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  sheet: { paddingHorizontal: theme.space['4'], maxHeight: '100%' },
  handleArea: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: minTouchTarget(),
  },
  header: { minHeight: theme.size['touch-min-ios'], justifyContent: 'center' },
  body: { flexShrink: 1 },
  scroll: { gap: theme.space['3'] },
  actions: { gap: theme.space['2'], paddingTop: theme.space['3'] },
});
