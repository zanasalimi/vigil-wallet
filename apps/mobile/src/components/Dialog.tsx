import { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type HostInstance,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { reduceMotion } from '../motion/reduceMotion';
import { reducedMotionDuration, spring, theme } from '../theme';
import { useFocusOnChange } from './a11y';
import { AppText } from './AppText';
import { Button } from './Button';
import { haptic } from './haptics';
import { HoldButton } from './HoldButton';
import { maxContentWidth } from '../layout/metrics';

export const dialogVariants = ['neutral', 'destructive', 'hold'] as const;
export type DialogVariant = (typeof dialogVariants)[number];

export interface DialogAction {
  label: string;
  onPress: () => void;
  /** The action cannot run now; `reason` says why, in text under the button. */
  disabled?: boolean;
  reason?: string;
}

export interface DialogProps {
  visible: boolean;
  title: string;
  body?: string;
  variant?: DialogVariant;
  /** Names its object, for example "Erase Vigil on this phone", never just "OK". */
  confirm: DialogAction;
  /** The safe choice. A tap on the scrim and Back both pick it. */
  cancel: DialogAction;
  /** A secondary choice between the two, for example returning leftover fees. */
  extra?: DialogAction;
  /** Loading or disabled while the confirmed action runs. A hold keeps its own states. */
  confirmState?: 'default' | 'loading' | 'disabled';
  /** For the `hold` variant: the verb the button holds for, such as "erase". */
  verb?: string;
  testID?: string;
}

// Where the dialog starts, from the kit: iOS arrives from slightly larger, Android from slightly
// smaller and a little below.
const iosFrom = 1.12;
const androidFrom = 0.9;
const androidRise = 12;

/**
 * A decision that blocks the flow. Centred, never dismissed by anything but its own two buttons,
 * the scrim and Back, and those always mean the safe choice.
 */
export function Dialog({
  visible,
  title,
  body,
  variant = 'neutral',
  confirm,
  cancel,
  extra,
  confirmState = 'default',
  verb = 'confirm',
  testID = 'dialog',
}: DialogProps) {
  const window = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);
  const titleRef = useRef<HostInstance>(null);
  const ios = Platform.OS === 'ios';
  useFocusOnChange(titleRef, visible ? title : null);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      // A destructive ask warns the hand; a plain confirmation stays quiet.
      if (variant !== 'neutral') haptic('warning');
      progress.value = reduceMotion.value
        ? withTiming(1, { duration: reducedMotionDuration })
        : withSpring(1, spring(ios ? 'bouncy' : 'smooth'));
      return;
    }
    const finish = (finished?: boolean) => {
      'worklet';
      if (finished === true) scheduleOnRN(setMounted, false);
    };
    progress.value = reduceMotion.value
      ? withTiming(0, { duration: reducedMotionDuration }, finish)
      : withSpring(0, spring('snappy'), finish);
  }, [visible, variant, ios, progress]);

  const cardStyle = useAnimatedStyle(() => {
    const p = progress.value;
    if (reduceMotion.value) return { opacity: p };
    const scale = ios ? iosFrom - (iosFrom - 1) * p : androidFrom + (1 - androidFrom) * p;
    return {
      opacity: Math.min(1, Math.max(0, p * 1.5)),
      transform: [{ scale }, { translateY: ios ? 0 : (1 - p) * androidRise }],
    };
  });
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, progress.value)) * theme.opacity.scrim,
  }));

  if (!mounted) return null;

  const width = Math.min(maxContentWidth('sheet'), window.width - theme.space['screen-gutter'] * 2);

  return (
    <Modal
      testID={`${testID}-modal`}
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={cancel.onPress}
    >
      <View style={styles.fill}>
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
            onPress={cancel.onPress}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
        <Animated.View
          testID={testID}
          accessibilityViewIsModal
          onAccessibilityEscape={cancel.onPress}
          style={[
            styles.card,
            {
              width,
              backgroundColor: theme.color.background.sheet,
              borderRadius: theme.radius.xl,
            },
            cardStyle,
          ]}
        >
          <View ref={titleRef} accessible accessibilityRole="header" accessibilityLabel={title}>
            <AppText variant="title-2" importantForAccessibility="no">
              {title}
            </AppText>
          </View>
          {body === undefined ? null : (
            <AppText variant="body" color="secondary">
              {body}
            </AppText>
          )}
          <View style={styles.actions}>
            {variant === 'hold' ? (
              <HoldButton
                testID={`${testID}-confirm`}
                variant="destructive"
                verb={verb}
                label={confirm.label}
                onConfirm={confirm.onPress}
              />
            ) : (
              <Button
                testID={`${testID}-confirm`}
                label={confirm.label}
                variant={variant === 'destructive' ? 'destructive' : 'primary'}
                state={confirm.disabled === true ? 'disabled' : confirmState}
                {...(confirm.reason === undefined ? {} : { reason: confirm.reason })}
                onPress={confirm.onPress}
              />
            )}
            {extra === undefined ? null : (
              <Button
                testID={`${testID}-extra`}
                label={extra.label}
                variant="secondary"
                onPress={extra.onPress}
              />
            )}
            <Button
              testID={`${testID}-cancel`}
              label={cancel.label}
              variant="ghost"
              onPress={cancel.onPress}
            />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  card: { gap: theme.space['3'], padding: theme.space['6'] },
  actions: { gap: theme.space['2'], paddingTop: theme.space['3'] },
});
