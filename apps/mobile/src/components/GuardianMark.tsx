import { useEffect, useId } from 'react';
import { Pressable } from 'react-native';
import Animated, {
  interpolateColor,
  type DerivedValue,
  type SharedValue,
  useAnimatedProps,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Svg, { Ellipse, Mask, Path, Rect } from 'react-native-svg';

import { copy } from '../copy/copy';
import { spring, theme, type SpringName } from '../theme';
import {
  eyeGeometry,
  closedMs,
  guardianDimensions,
  happyHopMs,
  happyLift,
  isAlive,
  lookReach,
  moodColors,
  moodShapes,
  startBlinkLoop,
  type EyeFrame,
  type GuardianMood,
  type GuardianSize,
} from './guardian';
import { useReducedMotion } from './useReducedMotion';

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);
const AnimatedPath = Animated.createAnimatedComponent(Path);

function move(name: SpringName, target: number): number {
  'worklet';
  return withSpring(target, spring(name));
}

interface EyeProps {
  side: -1 | 1;
  frame: SharedValue<EyeFrame>;
  color: DerivedValue<string>;
  width: number;
  height: number;
  maskId: string;
}

function Eye({ side, frame, color, width, height, maskId }: EyeProps) {
  const body = useAnimatedProps(() => {
    const g = eyeGeometry(side, frame.value, width, height);
    return {
      x: g.x,
      y: g.y,
      width: g.width,
      height: g.height,
      rx: g.radius,
      ry: g.radius,
      fill: color.value,
    };
  });
  const arch = useAnimatedProps(() => {
    const g = eyeGeometry(side, frame.value, width, height).arch;
    return g === null ? { cx: 0, cy: 0, rx: 0, ry: 0 } : { cx: g.cx, cy: g.cy, rx: g.rx, ry: g.ry };
  });
  // A path and not a polygon: the polygon turns its points into a path in JavaScript, so an
  // animated points value never reaches the native view.
  const slice = useAnimatedProps(() => ({
    d: eyeGeometry(side, frame.value, width, height).slice ?? 'M0,0',
  }));
  return (
    <>
      <Mask id={maskId} width={width} height={height} maskUnits="userSpaceOnUse">
        <Rect width={width} height={height} fill={shown} />
        <AnimatedEllipse animatedProps={arch} fill={carved} />
        <AnimatedPath animatedProps={slice} fill={carved} />
      </Mask>
      <AnimatedRect animatedProps={body} mask={`url(#${maskId})`} />
    </>
  );
}

export interface GuardianMarkProps {
  mood?: GuardianMood;
  size?: GuardianSize;
  /** Where the eyes look, each from -1 to 1. Only an idle guardian follows it. */
  look?: { x: number; y: number };
  /** Replaces the label that follows the mood. */
  label?: string;
  /** Set when text beside the mark already says what it says, so screen readers skip it. */
  decorative?: boolean;
  /** Each increase closes the eyes once, for a scripted moment such as the splash. */
  blinkSignal?: number;
  onPress?: () => void;
  /** What a tap does, read after the label. Without it a tappable mark would be a silent button. */
  pressHint?: string;
  testID?: string;
}

// The mask keeps the eye where it is white and carves it away where it is black. These are
// the canvas and text colours, not a palette choice: the mask only reads luminance.
const shown = theme.color.text.primary;
const carved = theme.color.background.canvas;

/**
 * The guardian: two soft eyes that blink, look around and change expression with the state of
 * a check. Every expression is a set of numbers on springs, so moods melt into each other.
 * With reduced motion the eyes show the mood and never move.
 */
export function GuardianMark({
  mood = 'idle',
  size = 'md',
  look,
  label,
  decorative = false,
  blinkSignal = 0,
  onPress,
  pressHint,
  testID = 'guardian-mark',
}: GuardianMarkProps) {
  const reduced = useReducedMotion();
  const { width, height } = guardianDimensions(size);
  const id = useId().replace(/[^A-Za-z0-9]/g, '');
  const start = moodShapes[mood];

  const rx = useSharedValue(start.rx);
  const ry = useSharedValue(start.ry);
  const smile = useSharedValue(start.smile);
  const tilt = useSharedValue(start.tilt);
  const gap = useSharedValue(start.gap);
  const lx = useSharedValue(0);
  const ly = useSharedValue(0);
  const blink = useSharedValue(0);
  const shake = useSharedValue(0);
  const time = useSharedValue(0);
  const moodValue = useSharedValue<GuardianMood>(mood);
  const colorFrom = useSharedValue(moodColors[mood]);
  const colorTo = useSharedValue(moodColors[mood]);
  const colorProgress = useSharedValue(1);

  useEffect(() => {
    const shape = moodShapes[mood];
    const next = moodColors[mood];
    moodValue.value = mood;
    if (reduced) {
      rx.value = shape.rx;
      ry.value = shape.ry;
      smile.value = shape.smile;
      tilt.value = shape.tilt;
      gap.value = shape.gap;
      lx.value = 0;
      ly.value = 0;
      shake.value = 0;
      colorFrom.value = next;
      colorTo.value = next;
      colorProgress.value = 1;
      return undefined;
    }
    rx.value = move('bouncy', shape.rx);
    ry.value = move('bouncy', shape.ry);
    smile.value = move('bouncy', shape.smile);
    tilt.value = move('bouncy', shape.tilt);
    gap.value = move('bouncy', shape.gap);
    colorFrom.value = colorTo.value;
    colorTo.value = next;
    colorProgress.value = 0;
    colorProgress.value = move('smooth', 1);
    if (mood !== 'idle') {
      lx.value = move('gentle', 0);
      ly.value = move('gentle', 0);
    }
    if (mood === 'alarm') {
      shake.value = 1;
      shake.value = move('shake', 0);
    }
    if (mood !== 'happy' && mood !== 'ok') return undefined;
    // A small hop up that settles back: the eyes light up as the arch closes.
    ly.value = move('gentle', happyLift);
    const settle = setTimeout(() => {
      ly.value = move('gentle', 0);
    }, happyHopMs);
    return () => {
      clearTimeout(settle);
    };
  }, [mood, reduced]);

  const lookX = look?.x;
  const lookY = look?.y;
  useEffect(() => {
    if (reduced || mood !== 'idle') return;
    lx.value = move('gentle', Math.max(-1, Math.min(1, lookX ?? 0)) * lookReach.x);
    ly.value = move('gentle', Math.max(-1, Math.min(1, lookY ?? 0)) * lookReach.y);
  }, [lookX, lookY, mood, reduced]);

  // Keyed on resting and not on the mood: stopping the loop between a blink and its reopening
  // would leave the lids shut, which is what a wrong password used to do to the lock screen.
  const resting = mood === 'sleep';
  useEffect(() => {
    if (reduced || resting) return;
    const stop = startBlinkLoop({
      blink: () => {
        blink.value = move('blink', 1);
      },
      open: () => {
        blink.value = move('blink', 0);
      },
      random: Math.random,
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (handle) => {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      },
    });
    return () => {
      stop();
      blink.value = move('blink', 0);
    };
  }, [resting, reduced]);

  useEffect(() => {
    if (reduced || blinkSignal === 0) return undefined;
    blink.value = move('blink', 1);
    const open = setTimeout(() => {
      blink.value = move('blink', 0);
    }, closedMs);
    return () => {
      clearTimeout(open);
    };
  }, [blinkSignal, reduced]);

  const clock = useFrameCallback((frame) => {
    time.value = frame.timeSinceFirstFrame / 1000;
  }, false);
  useEffect(() => {
    clock.setActive(!reduced && isAlive(mood));
    return () => {
      clock.setActive(false);
    };
  }, [clock, mood, reduced]);

  const frame = useDerivedValue<EyeFrame>(() => ({
    rx: rx.value,
    ry: ry.value,
    smile: smile.value,
    tilt: tilt.value,
    gap: gap.value,
    lx: lx.value,
    ly: ly.value,
    blink: blink.value,
    shake: shake.value,
    time: time.value,
    mood: moodValue.value,
  }));
  const color = useDerivedValue(() =>
    interpolateColor(colorProgress.value, [0, 1], [colorFrom.value, colorTo.value]),
  );

  const accessibility = decorative
    ? ({
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants',
      } as const)
    : ({
        accessible: true,
        accessibilityRole: 'image',
        accessibilityLabel: label ?? copy.guardian[mood],
      } as const);

  const mark = (
    <Svg
      width={width}
      height={height}
      testID={testID}
      {...(onPress === undefined ? accessibility : {})}
    >
      <Eye side={-1} frame={frame} color={color} width={width} height={height} maskId={`${id}l`} />
      <Eye side={1} frame={frame} color={color} width={width} height={height} maskId={`${id}r`} />
    </Svg>
  );

  if (onPress === undefined) return mark;
  return (
    <Pressable
      onPress={onPress}
      {...accessibility}
      {...(pressHint === undefined ? {} : { accessibilityHint: pressHint })}
      accessibilityRole="button"
      testID={`${testID}-press`}
    >
      {mark}
    </Pressable>
  );
}
