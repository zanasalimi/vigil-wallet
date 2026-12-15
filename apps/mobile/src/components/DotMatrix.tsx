import { memo, useEffect, useMemo, useRef } from 'react';
import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { reduceMotion } from '../motion/reduceMotion';
import { dotLayout, dotValue, spinPeriodMs, type Dot, type DotPattern } from './dotPatterns';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// A morph from one pattern to the next ripples outward from the centre: each dot waits its
// distance times this long, then eases over the second figure.
const morphDelayPerRadius = 200;
const morphMs = 280;
const morphTotalMs = morphMs + morphDelayPerRadius * 1.1;

export interface DotMatrixProps {
  pattern: DotPattern;
  /** Drives the `ring` pattern, 0 to 1. */
  progress?: SharedValue<number>;
  size?: number;
  color: string;
  /** Opacity of a dot that is not lit. */
  floor?: number;
  testID?: string;
}

interface DotViewProps {
  dot: Dot;
  size: number;
  grid: number;
  color: string;
  floor: number;
  pattern: DotPattern;
  from: number;
  clock: SharedValue<number>;
  time: SharedValue<number>;
  progress: SharedValue<number>;
}

const DotView = memo(function DotView({
  dot,
  size,
  grid,
  color,
  floor,
  pattern,
  from,
  clock,
  time,
  progress,
}: DotViewProps) {
  const step = size / grid;
  const radius = step * 0.34;
  const cx = ((dot.x + 1) / 2) * (size - step) + step / 2;
  const cy = ((dot.y + 1) / 2) * (size - step) + step / 2;
  const animatedProps = useAnimatedProps(() => {
    const target = dotValue(pattern, dot.x, dot.y, time.value, progress.value);
    const k = Math.min(1, Math.max(0, (clock.value - dot.r * morphDelayPerRadius) / morphMs));
    const eased = 1 - Math.pow(1 - k, 3);
    const value = from + (target - from) * eased;
    return { r: radius * (0.7 + 0.3 * value), fillOpacity: floor + (1 - floor) * value };
  });
  return <AnimatedCircle cx={cx} cy={cy} fill={color} animatedProps={animatedProps} />;
});

/**
 * The kit's dot grid: a spinner, a filling ring and the check, cross and exclamation glyphs, all
 * drawn on the UI thread. Changing the pattern morphs outward from the centre.
 */
export function DotMatrix({
  pattern,
  progress,
  size = 24,
  color,
  floor = 0.1,
  testID,
}: DotMatrixProps) {
  const grid = 9;
  const dots = useMemo(() => dotLayout(grid), []);
  const fallbackProgress = useSharedValue(0);
  const ringProgress = progress ?? fallbackProgress;
  const time = useSharedValue(0);
  const clock = useSharedValue(morphTotalMs);
  const previous = useRef<{ pattern: DotPattern; from: number[] }>({
    pattern,
    from: dots.map((dot) => dotValue(pattern, dot.x, dot.y, 0, 0)),
  });

  // Values the dots start the next morph from: the figure that was showing when the pattern changed.
  const from = useMemo(() => {
    if (previous.current.pattern === pattern) return previous.current.from;
    const settled = dots.map((dot) =>
      dotValue(previous.current.pattern, dot.x, dot.y, time.value, ringProgress.value),
    );
    previous.current = { pattern, from: settled };
    return settled;
  }, [pattern, dots]);

  useEffect(() => {
    if (from === previous.current.from && clock.value >= morphTotalMs) return;
    clock.value = 0;
    clock.value = reduceMotion.value
      ? morphTotalMs
      : withTiming(morphTotalMs, { duration: morphTotalMs, easing: Easing.linear });
  }, [pattern, from, clock]);

  useEffect(() => {
    if (pattern !== 'spin' || reduceMotion.value) {
      time.value = 0;
      return;
    }
    time.value = withRepeat(
      withTiming(spinPeriodMs / 1000, { duration: spinPeriodMs, easing: Easing.linear }),
      -1,
      false,
    );
  }, [pattern, time]);

  return (
    <Svg
      {...(testID === undefined ? {} : { testID })}
      width={size}
      height={size}
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {dots.map((dot, index) => (
        <DotView
          key={`${String(dot.x)}:${String(dot.y)}`}
          dot={dot}
          size={size}
          grid={grid}
          color={color}
          floor={floor}
          pattern={pattern}
          from={from[index] ?? 0}
          clock={clock}
          time={time}
          progress={ringProgress}
        />
      ))}
    </Svg>
  );
}
