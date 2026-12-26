import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type TextStyle } from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { reduceMotion } from '../motion/reduceMotion';
import { growIn, shrinkOut } from '../motion/rise';
import { spring, theme } from '../theme';
import { useTextStyle, type TextColor, type TextVariant } from './AppText';
import {
  columnSpeed,
  directionOf,
  flashMs,
  motionBlur,
  motionFade,
  pairFromRight,
  rollDelta,
  throttleLabel,
  type PairedCell,
  type SpokenLabel,
} from './odometerMath';

export interface OdometerProps {
  /** Already formatted by the shared formatter; the odometer only animates what it is given. */
  text: string;
  variant: TextVariant;
  color?: TextColor;
  /**
   * Extra room after each character, in points, usually negative. Every character is its own text,
   * and neither platform counts letter spacing after the last character of a run, so tracking
   * has to live here.
   */
  tracking?: number;
  /** Lets a caller set the symbol or the cents smaller or quieter, as the balance does. */
  styleFor?: (char: string, index: number, text: string) => CellStyle;
  /** Flash green or red with an arrow when the value changes. Off for a price that only follows a scrub. */
  flash?: boolean;
  /** An owner that speaks the amount itself, such as the balance header, so this is not a second stop. */
  grouped?: boolean;
  testID?: string;
}

export interface CellStyle {
  variant?: TextVariant;
  color?: TextColor;
  /** Size, line height or tracking the variant does not give, as the balance's small symbol needs. */
  style?: TextStyle;
  /** Pins the cell to the top of the line instead of the shared baseline, as a leading currency sign. */
  top?: boolean;
}

// The kit's CSS ease-out, which the colour fade uses.
const flashEasing = Easing.bezier(0, 0, 0.58, 1);
// A digit starts rolling a beat after the one to its right, so a change ripples through the number.
const staggerMs = 22;
const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] as const;

interface DigitProps {
  cell: PairedCell;
  direction: 1 | -1;
  order: number;
  variant: TextVariant;
  color: TextColor;
  style: TextStyle | undefined;
  /** A character that joins a number already on screen opens its width; the first value just appears. */
  grow: boolean;
  tracking: number;
  flashColor: SharedValue<number>;
}

function Digit({
  cell,
  direction,
  order,
  variant,
  color,
  style,
  grow,
  tracking,
  flashColor,
}: DigitProps) {
  const base = [useTextStyle(variant, color), style];
  const position = useSharedValue(Number(cell.char));
  const unit = useSharedValue(0);
  const speed = useSharedValue(0);

  useEffect(() => {
    const target = Number(cell.char);
    if (reduceMotion.value) {
      position.value = target;
      return;
    }
    const delta = rollDelta(position.value, target, direction);
    if (delta === 0) return;
    position.value = withDelay(
      order * staggerMs,
      withSpring(position.value + delta, spring('gentle')),
    );
  }, [cell.char, direction, order, position]);

  useAnimatedReaction(
    () => position.value,
    (current, previous) => {
      speed.value = previous === null ? 0 : columnSpeed(current, previous);
    },
  );

  const columnStyle = useAnimatedStyle(() => {
    const wrapped = ((position.value % 10) + 10) % 10;
    const blur = motionBlur(speed.value);
    return {
      transform: [{ translateY: -wrapped * unit.value }],
      opacity: 1 - motionFade(speed.value),
      filter: blur > 0.08 ? [{ blur }] : [],
    };
  });
  const cellStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      flashColor.value,
      [-1, 0, 1],
      [theme.color.status.danger, theme.color.text[color], theme.color.status.safe],
    ),
  }));

  function measure(event: LayoutChangeEvent) {
    unit.value = event.nativeEvent.layout.height;
  }

  return (
    <Animated.View
      {...(grow ? { entering: growIn(direction) } : {})}
      exiting={shrinkOut}
      style={[styles.cell, { marginRight: tracking }]}
    >
      {/* Sizes the cell: a digit of the real text, invisible, so tabular widths come for free. */}
      <Animated.Text onLayout={measure} style={[base, styles.sizer]}>
        {cell.char}
      </Animated.Text>
      <View style={styles.window} pointerEvents="none">
        <Animated.View style={columnStyle}>
          {digits.map((digit, index) => (
            <Animated.Text key={index} style={[base, cellStyle]}>
              {digit}
            </Animated.Text>
          ))}
        </Animated.View>
      </View>
    </Animated.View>
  );
}

function Fixed({
  char,
  variant,
  color,
  style,
  tracking,
  grow,
  top,
  direction,
}: {
  grow: boolean;
  direction: 1 | -1;
  char: string;
  variant: TextVariant;
  color: TextColor;
  style: TextStyle | undefined;
  tracking: number;
  top: boolean;
}) {
  const base = [useTextStyle(variant, color), style, { marginRight: tracking }];
  return (
    <Animated.View
      {...(grow ? { entering: growIn(direction) } : {})}
      exiting={shrinkOut}
      style={top ? [styles.cell, styles.top] : styles.cell}
    >
      <Animated.Text style={base}>{char}</Animated.Text>
    </Animated.View>
  );
}

/**
 * Money that rolls. Only the digits that changed move, each on `gentle` a beat after its
 * neighbour, and a change flashes green or red with an arrow so colour is never the only cue.
 * The first value appears at once, a digit that joins later grows in, and reduced motion sets every digit at once. Screen readers hear the
 * whole amount, refreshed at most every five seconds.
 */
export function Odometer({
  text,
  variant,
  color = 'primary',
  styleFor,
  tracking = 0,
  flash = true,
  grouped = false,
  testID = 'odometer',
}: OdometerProps) {
  const previous = useRef<string | null>(null);
  const flashColor = useSharedValue(0);
  const [arrow, setArrow] = useState<'up' | 'down' | null>(null);
  const [spoken, setSpoken] = useState<SpokenLabel>({ label: text, at: Date.now() });

  const first = previous.current === null;
  const direction = first ? 1 : directionOf(previous.current ?? text, text);
  const cells = useMemo(() => pairFromRight(previous.current ?? '', text), [text]);

  useEffect(() => {
    const before = previous.current;
    previous.current = text;
    setSpoken((current) => throttleLabel(current, text, Date.now()));
    if (before === null || before === text || !flash) return;
    setArrow(directionOf(before, text) > 0 ? 'up' : 'down');
    flashColor.value = withSequence(
      withTiming(directionOf(before, text), { duration: 0 }),
      withTiming(0, { duration: flashMs, easing: flashEasing }),
    );
  }, [text, flash, flashColor]);

  useEffect(() => {
    if (arrow === null) return;
    // The arrow outlives the colour a little so it can be read; both clear together with the value.
    const timer = setTimeout(() => {
      setArrow(null);
    }, flashMs);
    return () => {
      clearTimeout(timer);
    };
  }, [arrow, text]);

  const total = cells.length;
  return (
    <View
      testID={testID}
      style={styles.row}
      {...(grouped
        ? {}
        : {
            accessible: true,
            accessibilityRole: 'text',
            accessibilityLabel: spoken.label,
            accessibilityLiveRegion: 'polite',
          })}
    >
      {/* Each digit is its own text; read one by one they are not an amount. */}
      <View
        testID={`${testID}-cells`}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={styles.row}
      >
        {cells.map((cell, index) => {
          const custom = styleFor?.(cell.char, index, text);
          const cellVariant = custom?.variant ?? variant;
          const cellColor = custom?.color ?? color;
          return /\d/.test(cell.char) ? (
            <Digit
              key={total - index}
              cell={cell}
              direction={direction}
              order={total - 1 - index}
              variant={cellVariant}
              color={cellColor}
              style={custom?.style}
              grow={!first && cell.previous === null}
              tracking={tracking}
              flashColor={flashColor}
            />
          ) : (
            <Fixed
              key={total - index}
              char={cell.char}
              variant={cellVariant}
              color={cellColor}
              style={custom?.style}
              tracking={tracking}
              top={custom?.top === true}
              grow={!first && cell.previous === null}
              direction={direction}
            />
          );
        })}
        {arrow === null ? null : (
          <Animated.Text testID={`${testID}-arrow`} style={styles.arrow}>
            {arrow === 'up' ? '\u25B2' : '\u25BC'}
          </Animated.Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'baseline', flexDirection: 'row' },
  top: { alignSelf: 'flex-start' },
  cell: { overflow: 'hidden' },
  sizer: { opacity: 0 },
  window: { bottom: 0, left: 0, overflow: 'hidden', position: 'absolute', right: 0, top: 0 },
  arrow: {
    color: theme.color.text.secondary,
    fontSize: theme.typography.caption.fontSize,
    paddingLeft: theme.space['1'],
  },
});
