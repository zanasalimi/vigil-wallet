import { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { formatPrice } from '../money/amount';
import type { PricePoint } from '../prices/prices';
import { theme } from '../theme';
import { formatAbsolute } from '../time/time';
import { AppText } from './AppText';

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
  if (count <= 1 || width <= 0) return 0;
  const index = Math.round((x / width) * (count - 1));
  return Math.min(count - 1, Math.max(0, index));
}

export interface PriceChartProps {
  points: readonly PricePoint[];
  /** Spoken in place of the drawing, for example "ETH price, 1 day". */
  label: string;
  testID?: string;
}

/** A line chart that follows a finger. Touch only moves a readout; it never changes any value. */
export function PriceChart({ points, label, testID = 'price-chart' }: PriceChartProps) {
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const widthRef = useRef(0);
  const height = theme.size['chart-height'];

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          setActive(nearestPoint(points.length, event.nativeEvent.locationX, widthRef.current));
        },
        onPanResponderMove: (event) => {
          setActive(nearestPoint(points.length, event.nativeEvent.locationX, widthRef.current));
        },
        onPanResponderRelease: () => {
          setActive(null);
        },
        onPanResponderTerminate: () => {
          setActive(null);
        },
      }),
    [points.length],
  );

  function onLayout(event: LayoutChangeEvent) {
    widthRef.current = event.nativeEvent.layout.width;
    setWidth(event.nativeEvent.layout.width);
  }

  const coordinates = useMemo(
    () => chartCoordinates(points, width, height),
    [points, width, height],
  );
  const path = useMemo(() => chartPath(points, width, height), [points, width, height]);
  const selected = active === null ? undefined : points[active];
  const marker = active === null ? undefined : coordinates[active];
  const first = points[0];
  const last = points.at(-1);
  const summary =
    first === undefined || last === undefined
      ? label
      : `${label}, from ${formatPrice(first.usdE18)} to ${formatPrice(last.usdE18)}`;

  return (
    <View>
      <AppText
        variant="footnote"
        color="secondary"
        testID="chart-readout"
        style={styles.readout}
        accessibilityElementsHidden={selected === undefined}
      >
        {selected === undefined
          ? ' '
          : `${formatPrice(selected.usdE18)} \u00b7 ${formatAbsolute(selected.atMs)}`}
      </AppText>
      <View
        testID={testID}
        accessible
        accessibilityRole="image"
        accessibilityLabel={summary}
        onLayout={onLayout}
        style={{ height }}
        {...responder.panHandlers}
      >
        <Svg width={width} height={height}>
          <Path
            d={path}
            stroke={theme.color.text.primary}
            strokeWidth={2}
            fill="none"
            strokeLinejoin="round"
          />
          {marker === undefined ? null : (
            <Circle cx={marker.x} cy={marker.y} r={4} fill={theme.color.text.primary} />
          )}
        </Svg>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ readout: { minHeight: theme.space['6'] } });
