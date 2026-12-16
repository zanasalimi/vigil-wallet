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
import { Icon, type IconName } from './Icon';
import {
  dialogDisc,
  dialogActionsGap,
  dialogIconSize,
  dialogPadding,
  dialogTextButtonHeight,
  dialogWidth,
  hitSlopFor,
} from './metrics';
import { usePressPhysics } from './motion';
import { Spinner } from './Spinner';

/** Read once so the animated styles capture a number, not the whole theme. */
const scrim = theme.opacity.scrim;

export const dialogVariants = ['neutral', 'destructive', 'hold'] as const;
export type DialogVariant = (typeof dialogVariants)[number];

export const dialogTones = ['neutral', 'danger', 'warning'] as const;
export type DialogTone = (typeof dialogTones)[number];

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
  /** The picture in the disc above the title. A destructive ask shows a warning by default. */
  icon?: IconName;
  /** The disc's colour. Defaults to red for a destructive ask and grey otherwise. */
  tone?: DialogTone;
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
// smaller. Both settle on a spring and leave on `snappy`.
const iosFrom = 1.12;
const androidFrom = 0.9;

const discColors: Readonly<Record<DialogTone, { background: string; foreground: string }>> = {
  neutral: {
    background: theme.color.background['surface-3'],
    foreground: theme.color.text.primary,
  },
  danger: { background: theme.color.status['danger-bg'], foreground: theme.color.status.danger },
  warning: {
    background: theme.color.status['warning-bg'],
    foreground: theme.color.status.warning,
  },
};

/**
 * A decision that blocks the flow. Centred, never dismissed by anything but its own two buttons,
 * the scrim and Back, and those always mean the safe choice. iOS stacks full buttons under
 * centred text; Android left-aligns the text and ends with text buttons, as each platform does.
 */
export function Dialog({
  visible,
  title,
  body,
  variant = 'neutral',
  icon,
  tone,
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
      transform: [{ scale }],
    };
  });
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, progress.value)) * scrim,
  }));

  if (!mounted) return null;

  const width = Math.min(dialogWidth, window.width - theme.space['screen-gutter'] * 2);
  const destructive = variant !== 'neutral';
  const disc = discColors[tone ?? (destructive ? 'danger' : 'neutral')];
  const glyph = icon ?? (destructive ? 'alert' : 'info');
  const confirmBusy = confirmState === 'loading';
  const confirmInert = confirm.disabled === true || confirmState !== 'default';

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
            ios ? styles.cardIos : styles.cardMaterial,
            {
              width,
              backgroundColor: ios
                ? theme.color.background.dialog
                : theme.color.background['dialog-material'],
              borderRadius: ios ? theme.radius.dialog : theme.radius.xl,
            },
            cardStyle,
          ]}
        >
          <View
            testID={`${testID}-icon`}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            style={[styles.disc, ios ? styles.discIos : null, { backgroundColor: disc.background }]}
          >
            <Icon name={glyph} size={dialogIconSize} color={disc.foreground} />
          </View>
          <View
            ref={titleRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel={title}
            style={styles.titleBlock}
          >
            <AppText
              variant="title-3"
              importantForAccessibility="no"
              style={ios ? styles.centered : null}
            >
              {title}
            </AppText>
          </View>
          {body === undefined ? null : (
            <AppText variant="message" color="secondary" style={ios ? styles.centered : null}>
              {body}
            </AppText>
          )}
          {ios || variant === 'hold' ? (
            <View style={styles.actions}>
              {variant === 'hold' ? (
                <HoldButton
                  testID={`${testID}-confirm`}
                  variant="destructive"
                  size="md"
                  verb={verb}
                  label={confirm.label}
                  onConfirm={confirm.onPress}
                />
              ) : (
                <Button
                  testID={`${testID}-confirm`}
                  label={confirm.label}
                  size="md"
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
                  size="md"
                  variant="secondary"
                  onPress={extra.onPress}
                />
              )}
              <Button
                testID={`${testID}-cancel`}
                label={cancel.label}
                size="md"
                variant="secondary"
                onPress={cancel.onPress}
              />
            </View>
          ) : (
            <View style={styles.materialActions}>
              {confirm.disabled === true && confirm.reason !== undefined ? (
                <AppText variant="footnote" color="secondary">
                  {confirm.reason}
                </AppText>
              ) : null}
              <View style={styles.textActions}>
                <TextAction
                  testID={`${testID}-confirm`}
                  label={confirm.label}
                  color={destructive ? theme.color.status.danger : theme.color.text.primary}
                  inert={confirmInert}
                  busy={confirmBusy}
                  onPress={confirm.onPress}
                />
                {extra === undefined ? null : (
                  <TextAction
                    testID={`${testID}-extra`}
                    label={extra.label}
                    color={theme.color.text.secondary}
                    onPress={extra.onPress}
                  />
                )}
                <TextAction
                  testID={`${testID}-cancel`}
                  label={cancel.label}
                  color={theme.color.text.secondary}
                  onPress={cancel.onPress}
                />
              </View>
            </View>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

interface TextActionProps {
  label: string;
  color: string;
  onPress: () => void;
  inert?: boolean;
  busy?: boolean;
  testID: string;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Android's dialog buttons: bare words, no plate, a pill only while pressed. */
function TextAction({
  label,
  color,
  onPress,
  inert = false,
  busy = false,
  testID,
}: TextActionProps) {
  const [pressed, setPressed] = useState(false);
  const physics = usePressPhysics();
  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inert, busy }}
      disabled={inert}
      hitSlop={hitSlopFor(dialogTextButtonHeight)}
      onPress={onPress}
      onLayout={physics.onLayout}
      onPressIn={() => {
        setPressed(true);
        physics.pressIn();
      }}
      onPressOut={() => {
        setPressed(false);
        physics.pressOut();
      }}
      style={[
        styles.textAction,
        {
          backgroundColor: pressed ? theme.color.background['surface-3'] : 'transparent',
          opacity: inert && !busy ? theme.opacity.disabled : 1,
        },
        physics.style,
      ]}
    >
      {busy ? (
        <Spinner testID={`${testID}-spinner`} color={color} size={theme.size['icon-sm']} />
      ) : (
        <AppText variant="subhead" weight="600" importantForAccessibility="no" style={{ color }}>
          {label}
        </AppText>
      )}
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  fill: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  card: { gap: 0 },
  cardIos: {
    alignItems: 'stretch',
    paddingBottom: dialogPadding.bottom,
    paddingHorizontal: dialogPadding.side,
    paddingTop: dialogPadding.top,
  },
  cardMaterial: { padding: theme.space['6'] },
  disc: {
    alignItems: 'center',
    borderRadius: dialogDisc / 2,
    height: dialogDisc,
    justifyContent: 'center',
    marginBottom: theme.space['3.5'],
    width: dialogDisc,
  },
  discIos: { alignSelf: 'center', marginBottom: theme.space['3'] },
  titleBlock: { alignSelf: 'stretch', marginBottom: theme.space['1.5'] },
  centered: { textAlign: 'center' },
  actions: { gap: theme.space['2'], paddingTop: dialogActionsGap },
  materialActions: { gap: theme.space['2'], paddingTop: dialogActionsGap },
  textActions: {
    alignItems: 'center',
    flexDirection: 'row-reverse',
    flexWrap: 'wrap',
    gap: theme.space['1'],
  },
  textAction: {
    alignItems: 'center',
    borderRadius: dialogTextButtonHeight / 2,
    height: dialogTextButtonHeight,
    justifyContent: 'center',
    paddingHorizontal: theme.space['3.5'],
  },
});
