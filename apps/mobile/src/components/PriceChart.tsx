import { useEffect, useMemo, useState } from 'react';
import {
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, {
  ClipPath,
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';

import { formatPrice } from '../money/amount';
import type { PricePoint } from '../prices/prices';
import { spring, theme } from '../theme';
import { formatAbsolute } from '../time/time';
import { AppText } from './AppText';
import { reduceMotion } from '../motion/reduceMotion';

/** Plot coordinates are the one place floating point is allowed; prices stay bigint. */
export function chartCoordinates(
  points: readonly PricePoint[],
  width: number,
  height: number,
): { x: number; y: number }[] {
  const first = points[0];
  if (first === undefined) return [];
  let low = first.usdE18;
  let high = first.usdE18;
  for (const point of points) {
    if (point.usdE18 < low) low = point.usdE18;
    if (point.usdE18 > high) high = point.usdE18;
  }
  const span = Number(high - low);
  const last = Math.max(points.length - 1, 1);
  return points.map((point, at) => ({
    x: Math.round((at / last) * width * 100) / 100,
    y:
      span === 0
        ? height / 2
        : Math.round((height - (Number(point.usdE18 - low) / span) * height) * 100) / 100,
  }));
}

export function chartPath(points: readonly PricePoint[], width: number, height: number): string {
  return chartCoordinates(points, width, height)
    .map((at, index) => `${index === 0 ? 'M' : 'L'}${String(at.x)} ${String(at.y)}`)
    .join('');
}

// A range change redraws the line from this many heights, so lines of different length can blend.
const morphSamples = 64;

/** The heights re-read at `count` evenly spaced positions, ends kept, so any two lines can blend. */
export function resampleYs(ys: readonly number[], count: number): number[] {
  'worklet';
  const out: number[] = [];
  const last = ys.length - 1;
  for (let at = 0; at < count; at += 1) {
    if (last < 0) {
      out.push(0);
    } else if (last === 0) {
      out.push(ys[0] ?? 0);
    } else {
      const place = (at / Math.max(count - 1, 1)) * last;
      const below = Math.floor(place);
      const above = Math.min(last, below + 1);
      const lowY = ys[below] ?? 0;
      const highY = ys[above] ?? 0;
      out.push(lowY + (highY - lowY) * (place - below));
    }
  }
  return out;
}

/** The line part-way from one set of heights to another, `t` running 0 to 1. */
export function morphPath(
  from: readonly number[],
  to: readonly number[],
  t: number,
  width: number,
): string {
  'worklet';
  const last = Math.max(to.length - 1, 1);
  let d = '';
  for (let at = 0; at < to.length; at += 1) {
    const start = from[at] ?? 0;
    const y = start + ((to[at] ?? 0) - start) * t;
    const x = Math.round((at / last) * width * 100) / 100;
    d += `${at === 0 ? 'M' : 'L'}${String(x)} ${String(Math.round(y * 100) / 100)}`;
  }
  return d;
}

/** The line closed down to the baseline; empty when there is no line, which the Android parser would reject. */
export function areaPath(line: string, height: number): string {
  'worklet';
  return line === '' ? '' : `${line}V${String(height)}H0Z`;
}

export function nearestPoint(count: number, x: number, width: number): number {
  'worklet';
  if (count <= 1 || width <= 0) return 0;
  const index = Math.round((x / width) * (count - 1));
  return Math.min(count - 1, Math.max(0, index));
}

export interface PriceChartProps {
  points: readonly PricePoint[];
  /** Spoken in place of the drawing, for example "ETH price, 1 day". */
  label: string;
  /** Short screens draw the chart lower so the balance and actions stay in view. */
  compact?: boolean;
  /** Called with the sample under the finger, and null when it lifts, so a price above can follow. */
  onScrub?: (index: number | null) => void;
  testID?: string;
}

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);
const morphSpring = spring('gentle');

// The kit draws the chart 170 tall; the compact one keeps its own height. The token set names neither.
const kitChartHeight = 170;
const compactChartHeight = 160;
// The tooltip over the finger is about this wide; it is kept inside the chart.
const tooltipWidth = 120;
const endDotRing = 2.5;
const scrubDotRing = 3;
const scrubDotRadius = 5.5;

export function chartHeight(compact: boolean): number {
  return compact ? compactChartHeight : kitChartHeight;
}
const pulseMs = 1800;
const idle = -1;

/**
 * A line chart that follows a finger. The cursor, the dimmed future and the dot ride on the UI
 * thread; only the readout above crosses to JavaScript, and only when the sample changes. Touch
 * moves a readout and never changes any value.
 */
export function PriceChart({
  points,
  label,
  compact = false,
  onScrub,
  testID = 'price-chart',
}: PriceChartProps) {
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const height = chartHeight(compact);
  const cursor = useSharedValue(idle);
  const pulse = useSharedValue(0);
  const progress = useSharedValue(1);
  const fromYs = useSharedValue<number[]>([]);
  const toYs = useSharedValue<number[]>([]);
  const settledPath = useSharedValue('');

  const coordinates = useMemo(
    () => chartCoordinates(points, width, height),
    [points, width, height],
  );
  const path = useMemo(() => chartPath(points, width, height), [points, width, height]);
  const xs = useMemo(() => coordinates.map((at) => at.x), [coordinates]);
  const ys = useMemo(() => coordinates.map((at) => at.y), [coordinates]);
  const count = points.length;

  // A new range blends from what is on screen to the new line on the gentle spring; the first
  // draw and reduced motion go straight to the line.
  useEffect(() => {
    if (width === 0 || ys.length === 0) return;
    // The line's x positions follow the width, so the settled drawing is kept current even when no morph runs.
    settledPath.value = path;
    const next = resampleYs(ys, morphSamples);
    const was = toYs.value;
    if (was.length === next.length && was.every((value, at) => value === next[at])) return;
    const instant = was.length === 0 || reduceMotion.value;
    fromYs.value = instant
      ? next
      : fromYs.value.map((from, at) => from + ((was[at] ?? from) - from) * progress.value);
    toYs.value = next;
    if (instant) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withSpring(1, morphSpring);
  }, [ys, width, path, progress, fromYs, toYs, settledPath]);

  useEffect(() => {
    if (reduceMotion.value) {
      pulse.value = 0;
      return;
    }
    pulse.value = withRepeat(
      withTiming(1, { duration: pulseMs, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
  }, [pulse]);

  const show = (index: number) => {
    setActive(index);
    onScrub?.(index);
  };
  const hide = () => {
    setActive(null);
    onScrub?.(null);
  };

  const pan = usePanGesture({
    activeOffsetX: [-1, 1],
    failOffsetY: [-48, 48],
    onActivate: (event) => {
      'worklet';
      const at = nearestPoint(count, event.x, width);
      cursor.value = xs[at] ?? idle;
      scheduleOnRN(show, at);
    },
    onUpdate: (event) => {
      'worklet';
      const at = nearestPoint(count, event.x, width);
      cursor.value = xs[at] ?? idle;
      scheduleOnRN(show, at);
    },
    onFinalize: () => {
      'worklet';
      cursor.value = idle;
      scheduleOnRN(hide);
    },
  });

  const area = useAnimatedProps(() => ({
    d: areaPath(
      progress.value >= 1
        ? settledPath.value
        : morphPath(fromYs.value, toYs.value, progress.value, width),
      height,
    ),
  }));
  const drawn = useAnimatedProps(() => ({
    d:
      progress.value >= 1
        ? settledPath.value
        : morphPath(fromYs.value, toYs.value, progress.value, width),
  }));
  const clip = useAnimatedProps(() => ({ width: cursor.value === idle ? width : cursor.value }));
  const line = useAnimatedProps(() => ({
    x1: cursor.value,
    x2: cursor.value,
    opacity: cursor.value === idle ? 0 : 1,
  }));
  const endDot = useAnimatedProps(() => {
    const lastAt = toYs.value.length - 1;
    const from = fromYs.value[lastAt] ?? 0;
    return {
      cx: width,
      cy: from + ((toYs.value[lastAt] ?? 0) - from) * progress.value,
      r: 4 + (reduceMotion.value ? 0 : pulse.value * 2),
      opacity: cursor.value === idle ? 1 : 0,
    };
  });
  const scrubDot = useAnimatedProps(() => {
    const at = nearestPoint(count, cursor.value, width);
    return { cx: cursor.value, cy: ys[at] ?? 0, opacity: cursor.value === idle ? 0 : 1 };
  });

  const selected = active === null ? undefined : points[active];
  const first = points[0];
  const last = points.at(-1);
  const end = coordinates.at(-1);
  const baseline = coordinates[0]?.y ?? height / 2;
  const summary =
    first === undefined || last === undefined
      ? label
      : `${label}, from ${formatPrice(first.usdE18)} to ${formatPrice(last.usdE18)}`;
  const step = Math.max(1, Math.floor(count / 10));
  const readout =
    selected === undefined
      ? undefined
      : `${formatPrice(selected.usdE18)} \u00b7 ${formatAbsolute(selected.atMs)}`;
  const moving = first !== undefined && last !== undefined && last.usdE18 < first.usdE18;
  const tone = moving ? theme.color.status.danger : theme.color.status.safe;
  const tipX = Math.min(
    Math.max((active === null ? 0 : (xs[active] ?? 0)) - tooltipWidth / 2, 0),
    Math.max(width - tooltipWidth, 0),
  );

  // A screen reader cannot drag, so increment and decrement walk the samples instead.
  function onAccessibilityAction(event: AccessibilityActionEvent) {
    const from = active ?? count - 1;
    if (event.nativeEvent.actionName === 'increment') show(Math.min(count - 1, from + step));
    if (event.nativeEvent.actionName === 'decrement') show(Math.max(0, from - step));
  }

  function onLayout(event: LayoutChangeEvent) {
    setWidth(event.nativeEvent.layout.width);
  }

  return (
    <View>
      <View style={styles.tipRow}>
        <AppText
          variant="caption"
          weight="500"
          color="secondary"
          testID="chart-readout"
          style={[styles.tip, { left: tipX }]}
          accessibilityElementsHidden={selected === undefined}
        >
          {selected === undefined ? ' ' : formatAbsolute(selected.atMs)}
        </AppText>
      </View>
      <GestureDetector gesture={pan}>
        <View
          testID={testID}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={summary}
          accessibilityValue={readout === undefined ? {} : { text: readout }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={onAccessibilityAction}
          onLayout={onLayout}
          style={{ height }}
        >
          <Svg width={width} height={height}>
            <Defs>
              <LinearGradient id="chart-area" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={tone} stopOpacity={0.14} />
                <Stop offset="1" stopColor={tone} stopOpacity={0} />
              </LinearGradient>
              <ClipPath id="chart-past">
                <AnimatedRect height={height} animatedProps={clip} />
              </ClipPath>
            </Defs>
            <Line
              x1={0}
              x2={width}
              y1={baseline}
              y2={baseline}
              stroke={theme.color.border.hairline}
              strokeWidth={1}
              strokeDasharray="1 5"
              strokeLinecap="round"
            />
            {path === '' ? null : (
              <>
                <AnimatedPath
                  animatedProps={area}
                  clipPath="url(#chart-past)"
                  fill="url(#chart-area)"
                />
                <AnimatedPath
                  animatedProps={drawn}
                  stroke={theme.color.text.tertiary}
                  strokeWidth={2}
                  fill="none"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <AnimatedPath
                  animatedProps={drawn}
                  clipPath="url(#chart-past)"
                  stroke={tone}
                  strokeWidth={2}
                  fill="none"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </>
            )}
            <AnimatedLine
              y1={0}
              y2={height}
              stroke={theme.color.text.tertiary}
              strokeWidth={1}
              animatedProps={line}
            />
            {end === undefined ? null : (
              <AnimatedCircle
                fill={tone}
                stroke={theme.color.background.canvas}
                strokeWidth={endDotRing}
                animatedProps={endDot}
              />
            )}
            <AnimatedCircle
              r={scrubDotRadius}
              fill={theme.color.text.primary}
              stroke={theme.color.background.canvas}
              strokeWidth={scrubDotRing}
              animatedProps={scrubDot}
            />
          </Svg>
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  tipRow: { height: theme.space['6'] },
  tip: { position: 'absolute', textAlign: 'center', top: theme.space['1'], width: tooltipWidth },
});
