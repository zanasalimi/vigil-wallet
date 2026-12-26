import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type HostInstance,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  SlideInRight,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { componentCopy } from '../copy/components';
import { columnWidth, sheetClamp, sheetDetentHeight, sheetFooterInset } from '../layout/metrics';
import { useLayout } from '../layout/useLayout';
import { rubber, sheetShouldClose } from '../motion/physics';
import { reduceMotion } from '../motion/reduceMotion';
import { useKeyboardHeight } from '../shell/useKeyboardHeight';
import { reducedMotionDuration, spring, theme } from '../theme';
import { AppText } from './AppText';
import { announce, useFocusOnChange } from './a11y';
import { haptic } from './haptics';
import { IconButton } from './IconButton';
import { Overlay } from './Overlay';
import { iconButtonSmall, sheetGrabHeight, sheetHandleMaterial } from './metrics';
import { useReducedMotion } from './useReducedMotion';

/** Read once so the animated styles capture a number, not the whole theme. */
const scrim = theme.opacity.scrim;

export const sheetDetents = ['content', 'medium', 'large'] as const;
export type SheetDetent = (typeof sheetDetents)[number];

export interface SheetProps {
  visible: boolean;
  title: string;
  onDismiss: () => void;
  /** What the system Back gesture does. Without it, Back dismisses; a multi-step sheet steps back first. */
  onBack?: () => void;
  children: ReactNode;
  /** Pinned to the bottom, above the safe area. */
  actions?: ReactNode;
  detent?: SheetDetent;
  /** Changing the step slides the new content in from the right. */
  step?: number;
  /** A sheet that waits for a decision ignores a tap on the scrim and shows no close button. */
  mustDecide?: boolean;
  /**
   * Draws no header row: the content leads with its own picture and title, as the kit's notice
   * sheets do. The title is still announced when the sheet opens; closing is the content's job.
   */
  bare?: boolean;
  /** Leaves out the header's close button when the sheet's own actions already close it. */
  hideClose?: boolean;
  testID?: string;
}

// The kit slides the sheet a little further than its own height so its shadow clears the edge.
const hiddenExtra = 24;
// How far a rubber-banded pull above the rest position can go.
const pullLimit = 40;
// Reduced motion rises 8 dp while it fades.
const reducedRise = 8;

export function Sheet({
  visible,
  title: titleProp,
  onDismiss,
  onBack,
  children: childrenProp,
  actions: actionsProp,
  detent = 'content',
  step = 0,
  mustDecide = false,
  bare = false,
  hideClose = false,
  testID = 'sheet',
}: SheetProps) {
  const insets = useSafeAreaInsets();
  const { compactHeight } = useLayout();
  const window = useWindowDimensions();
  const keyboardHeight = useKeyboardHeight();
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  // Distance from fully open, in points: zero at rest, the sheet's height when gone.
  const offset = useSharedValue(window.height);
  const height = useSharedValue(window.height);
  const fade = useSharedValue(0);
  const start = useSharedValue(0);
  const scrolled = useSharedValue(0);
  const titleRef = useRef<HostInstance>(null);
  // The parent often clears its content the moment it closes the sheet. Keeping the last
  // open content stops the title and body flashing empty during the slide out.
  const shown = useRef({ title: titleProp, children: childrenProp, actions: actionsProp });
  if (visible) shown.current = { title: titleProp, children: childrenProp, actions: actionsProp };
  const { title, children, actions } = shown.current;
  useFocusOnChange(titleRef, visible ? `${String(step)}|${title}` : null);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      announce(componentCopy.sheet.announce(title));
      haptic('primary-press');
      if (reduceMotion.value) {
        offset.value = 0;
        fade.value = withTiming(1, { duration: reducedMotionDuration });
      } else {
        fade.value = 1;
        offset.value = withSpring(0, spring('smooth'));
      }
      return;
    }
    const finish = (finished?: boolean) => {
      'worklet';
      if (finished === true) scheduleOnRN(setMounted, false);
    };
    if (reduceMotion.value) {
      fade.value = withTiming(0, { duration: reducedMotionDuration }, finish);
    } else {
      offset.value = withSpring(height.value + hiddenExtra, spring('smooth'), finish);
    }
  }, [visible]);

  const onScroll = useAnimatedScrollHandler((event) => {
    scrolled.value = event.contentOffset.y;
  });

  // The whole sheet drags, but a drag that starts while the content is scrolled belongs to the scroll.
  const pan = usePanGesture({
    activeOffsetY: 8,
    failOffsetX: [-24, 24],
    onActivate: () => {
      'worklet';
      start.value = scrolled.value <= 0 ? offset.value : -1;
    },
    onUpdate: (event) => {
      'worklet';
      if (start.value < 0) return;
      const raw = start.value + event.translationY;
      offset.value = raw < 0 ? rubber(raw, pullLimit) : raw;
    },
    onDeactivate: (event) => {
      'worklet';
      if (start.value < 0) return;
      const range = height.value + hiddenExtra;
      if (sheetShouldClose(offset.value, event.velocityY, height.value)) {
        offset.value = withSpring(range, { ...spring('smooth'), velocity: event.velocityY });
        scheduleOnRN(onDismiss);
        return;
      }
      offset.value = withSpring(0, { ...spring('smooth'), velocity: event.velocityY });
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({
    opacity: reduceMotion.value ? fade.value : 1,
    transform: [
      {
        translateY: reduceMotion.value ? (1 - fade.value) * reducedRise : offset.value,
      },
    ],
  }));
  // The scrim follows the finger: it is as dark as the sheet is open.
  const scrimStyle = useAnimatedStyle(() => {
    const range = height.value + hiddenExtra;
    const open = reduceMotion.value
      ? fade.value
      : 1 - Math.min(1, Math.max(0, offset.value / range));
    return { opacity: open * scrim };
  });

  if (!mounted) return null;

  const detentHeight = sheetDetentHeight(detent, window.height, insets.top);
  // The keyboard takes room from the bottom and the sheet is pushed up by what it covers, so a
  // tall sheet would leave through the top. Keeping it under the status bar keeps its title and
  // search field in view.
  const aboveKeyboard =
    keyboardHeight === 0 ? undefined : sheetClamp(window.height - keyboardHeight, insets.top);
  const fixedHeight =
    detentHeight === undefined || aboveKeyboard === undefined
      ? detentHeight
      : Math.min(detentHeight, aboveKeyboard);
  const width = columnWidth(window.width, 'sheet');
  const ios = Platform.OS === 'ios';
  const grabber = ios
    ? { width: theme.size['sheet-handle-width'], height: theme.size['sheet-handle-height'] }
    : sheetHandleMaterial;

  const entering = reduced
    ? FadeIn.duration(reducedMotionDuration)
    : SlideInRight.springify()
        .stiffness(spring('smooth').stiffness)
        .damping(spring('smooth').damping);

  return (
    <Overlay onRequestClose={onBack ?? onDismiss}>
      <View style={styles.fill}>
        {/* Padding on both platforms. With `height` the view shrinks, measures no overlap with
            the keyboard any more, grows back and shrinks again, so the sheet jumps up and down. */}
        <KeyboardAvoidingView
          testID="sheet-keyboard-avoider"
          behavior="padding"
          style={styles.fill}
        >
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: theme.color.background.canvas },
              scrimStyle,
            ]}
          >
            <Pressable
              testID={`${testID}-scrim`}
              accessible={false}
              onPress={mustDecide ? undefined : onDismiss}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
          <GestureDetector gesture={pan}>
            <Animated.View
              testID={testID}
              accessibilityViewIsModal
              onAccessibilityEscape={mustDecide ? undefined : onDismiss}
              onLayout={(event) => {
                height.value = event.nativeEvent.layout.height;
              }}
              style={[
                styles.sheet,
                {
                  width,
                  backgroundColor: theme.color.background.sheet,
                  borderTopLeftRadius: ios ? theme.radius.plate : theme.radius.xl,
                  borderTopRightRadius: ios ? theme.radius.plate : theme.radius.xl,
                },
                // Pinned actions carry the inset themselves; without them the content would end
                // under the gesture bar.
                actions === undefined
                  ? { paddingBottom: sheetFooterInset(insets.bottom, compactHeight) }
                  : null,
                fixedHeight === undefined ? null : { height: fixedHeight },
                aboveKeyboard === undefined ? null : { maxHeight: aboveKeyboard },
                sheetStyle,
              ]}
            >
              <View
                testID="sheet-handle"
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
                style={styles.grab}
              >
                <View
                  testID="sheet-handle-bar"
                  style={{
                    width: grabber.width,
                    height: grabber.height,
                    borderRadius: grabber.height / 2,
                    backgroundColor: theme.color.background['surface-4'],
                  }}
                />
              </View>
              {bare ? null : (
                <View style={styles.header}>
                  <View style={styles.headerSide} />
                  <View
                    ref={titleRef}
                    accessible
                    accessibilityRole="header"
                    accessibilityLabel={title}
                    style={styles.titleBlock}
                  >
                    <AppText variant="title-3" importantForAccessibility="no" style={styles.title}>
                      {title}
                    </AppText>
                  </View>
                  <View style={styles.headerSide}>
                    {mustDecide || hideClose ? null : (
                      <IconButton
                        testID="sheet-close"
                        icon="close"
                        label={componentCopy.close}
                        size="sm"
                        onPress={onDismiss}
                      />
                    )}
                  </View>
                </View>
              )}
              <Animated.View key={step} {...(step === 0 ? {} : { entering })} style={styles.body}>
                <Animated.ScrollView
                  showsVerticalScrollIndicator={false}
                  showsHorizontalScrollIndicator={false}
                  testID="sheet-scroll"
                  onScroll={onScroll}
                  scrollEventThrottle={16}
                  bounces={false}
                  contentContainerStyle={styles.scroll}
                  keyboardShouldPersistTaps="handled"
                >
                  {children}
                </Animated.ScrollView>
              </Animated.View>
              {actions === undefined ? null : (
                <View
                  testID="sheet-actions"
                  style={[
                    styles.actions,
                    { paddingBottom: sheetFooterInset(insets.bottom, compactHeight) },
                  ]}
                >
                  {actions}
                </View>
              )}
            </Animated.View>
          </GestureDetector>
        </KeyboardAvoidingView>
      </View>
    </Overlay>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    alignSelf: 'center',
    paddingHorizontal: theme.space['4'],
    paddingTop: theme.space['2'],
    maxHeight: '100%',
  },
  // Decoration, not a control: the close button in the header is the way out without a gesture.
  grab: {
    alignItems: 'center',
    height: sheetGrabHeight,
    justifyContent: 'center',
    marginBottom: theme.space['0.5'],
    marginTop: -theme.space['0.5'],
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
    justifyContent: 'space-between',
    marginBottom: theme.space['2'],
    minHeight: theme.size['touch-min-ios'],
  },
  headerSide: { alignItems: 'flex-end', width: iconButtonSmall },
  titleBlock: { alignItems: 'center', flex: 1 },
  title: { textAlign: 'center' },
  body: { flexShrink: 1 },
  scroll: { gap: theme.space['3'] },
  actions: { gap: theme.space['2'], paddingTop: theme.space['3'] },
});
