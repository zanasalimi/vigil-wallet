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
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { ClipPath, Circle, Defs, Line, Path, Rect } from 'react-native-svg';

import { formatPrice } from '../money/amount';
import type { PricePoint } from '../prices/prices';
import { theme } from '../theme';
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
  testID?: string;
}

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// The design system gives the compact chart its own height; the token set has no name for it.
const compactChartHeight = 160;

export function chartHeight(compact: boolean): number {
  return compact ? compactChartHeight : theme.size['chart-height'];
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
  testID = 'price-chart',
}: PriceChartProps) {
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const height = chartHeight(compact);
  const cursor = useSharedValue(idle);
  const pulse = useSharedValue(0);

  const coordinates = useMemo(
    () => chartCoordinates(points, width, height),
    [points, width, height],
  );
  const path = useMemo(() => chartPath(points, width, height), [points, width, height]);
  const xs = useMemo(() => coordinates.map((at) => at.x), [coordinates]);
  const ys = useMemo(() => coordinates.map((at) => at.y), [coordinates]);
  const count = points.length;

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
  };
  const hide = () => {
    setActive(null);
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

  const clip = useAnimatedProps(() => ({ width: cursor.value === idle ? width : cursor.value }));
  const line = useAnimatedProps(() => ({
    x1: cursor.value,
    x2: cursor.value,
    opacity: cursor.value === idle ? 0 : 1,
  }));
  const endDot = useAnimatedProps(() => ({
    r: 4 + (reduceMotion.value ? 0 : pulse.value * 2),
    opacity: cursor.value === idle ? 1 : 0,
  }));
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

  // A screen reader cannot drag, so increment and decrement walk the samples instead.
  function onAccessibilityAction(event: AccessibilityActionEvent) {
    const from = active ?? count - 1;
    if (event.nativeEvent.actionName === 'increment') setActive(Math.min(count - 1, from + step));
    if (event.nativeEvent.actionName === 'decrement') setActive(Math.max(0, from - step));
  }

  function onLayout(event: LayoutChangeEvent) {
    setWidth(event.nativeEvent.layout.width);
  }

  return (
    <View>
      <AppText
        variant="footnote"
        color="secondary"
        testID="chart-readout"
        style={styles.readout}
        accessibilityElementsHidden={selected === undefined}
      >
        {readout ?? ' '}
      </AppText>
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
              strokeDasharray="4 4"
            />
            <Path
              d={path}
              stroke={theme.color.text.tertiary}
              strokeWidth={2}
              fill="none"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <Path
              d={path}
              clipPath="url(#chart-past)"
              stroke={theme.color.text.primary}
              strokeWidth={2}
              fill="none"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <AnimatedLine
              y1={0}
              y2={height}
              stroke={theme.color.text.tertiary}
              strokeWidth={1}
              animatedProps={line}
            />
            {end === undefined ? null : (
              <AnimatedCircle
                cx={end.x}
                cy={end.y}
                fill={theme.color.text.primary}
                animatedProps={endDot}
              />
            )}
            <AnimatedCircle r={4} fill={theme.color.text.primary} animatedProps={scrubDot} />
          </Svg>
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({ readout: { minHeight: theme.space['6'] } });
