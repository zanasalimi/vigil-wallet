import { useMemo, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useLayout } from '../layout/useLayout';
import { theme } from '../theme';
import { roundedRectPath } from './roundedRect';
import {
  alignmentModules,
  alignmentRingRadius,
  alignmentStroke,
  dotRadius,
  finderCoreRadius,
  finderModules,
  finderRingRadius,
  qrGeometry,
  type QrGeometry,
} from './qrGeometry';

export interface QrCodeProps {
  /** The text the code carries, for example the plain checksummed address. */
  value: string;
  /** Shown to screen readers; the code itself is not readable by them. */
  label: string;
  /** Drawn on the dark centre mark instead of the still eyes, for a mark that moves. */
  centre?: ReactNode;
  testID?: string;
}

const ink = theme.color.background.canvas;
const plate = theme.color.text.primary;

function dotsPath(dots: QrGeometry['dots']): string {
  const r = dotRadius;
  return dots
    .map(
      ({ x, y }) =>
        `M${String(x - r)} ${String(y)}a${String(r)} ${String(r)} 0 1 0 ${String(r * 2)} 0a${String(r)} ${String(r)} 0 1 0 ${String(-r * 2)} 0`,
    )
    .join('');
}

/**
 * Round dots, rounded finder patterns and a centre mark on a white plate. Error correction is
 * level H so the mark costs no reliability; the plate keeps the quiet zone scanners need.
 */
export function QrCode({ value, label, centre, testID = 'qr-code' }: QrCodeProps) {
  const geometry = useMemo(() => qrGeometry(value), [value]);
  const { width } = useWindowDimensions();
  const { compactHeight } = useLayout();
  const side = Math.min(
    compactHeight ? theme.size['qr-code-sm'] : theme.size['qr-code'],
    width - theme.space['screen-gutter'] * 2,
  );
  const { total, finders, mark } = geometry;
  const path = useMemo(() => dotsPath(geometry.dots), [geometry.dots]);
  // The eyes keep dark room around them on the plate, as the kit's mark does.
  const eye = { width: mark.size * 0.16, height: mark.size * 0.29, radius: mark.size * 0.08 };
  const eyeY = mark.y + (mark.size - eye.height) / 2;
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[
        styles.card,
        { height: side, width: side },
        compactHeight ? { borderRadius: theme.radius['qr-sm'] } : null,
      ]}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${String(total)} ${String(total)}`}>
        <Path d={path} fill={ink} />
        {finders.map((finder) => (
          <Path
            key={`ring-${String(finder.x)}-${String(finder.y)}`}
            d={roundedRectPath(
              finder.x + 0.5,
              finder.y + 0.5,
              finderModules - 1,
              finderModules - 1,
              finderRingRadius,
            )}
            fill="none"
            stroke={ink}
            strokeWidth={1}
          />
        ))}
        {geometry.alignments.map((a) => (
          <Path
            key={`align-${String(a.x)}-${String(a.y)}`}
            d={roundedRectPath(
              a.x + 0.5,
              a.y + 0.5,
              alignmentModules - 1,
              alignmentModules - 1,
              alignmentRingRadius,
            )}
            fill="none"
            stroke={ink}
            strokeWidth={alignmentStroke}
          />
        ))}
        {finders.map((finder) => (
          <Path
            key={`core-${String(finder.x)}-${String(finder.y)}`}
            d={roundedRectPath(finder.x + 2, finder.y + 2, 3, 3, finderCoreRadius)}
            fill={ink}
          />
        ))}
        <Path
          d={roundedRectPath(mark.x, mark.y, mark.size, mark.size, mark.size * 0.32)}
          fill={ink}
        />
        {centre === undefined ? (
          <>
            <Path
              d={roundedRectPath(
                mark.x + mark.size * 0.32 - eye.width / 2,
                eyeY,
                eye.width,
                eye.height,
                eye.radius,
              )}
              fill={plate}
            />
            <Path
              d={roundedRectPath(
                mark.x + mark.size * 0.68 - eye.width / 2,
                eyeY,
                eye.width,
                eye.height,
                eye.radius,
              )}
              fill={plate}
            />
          </>
        ) : null}
      </Svg>
      {centre === undefined ? null : (
        <View
          pointerEvents="none"
          style={[
            styles.centre,
            {
              left: (mark.x / total) * side,
              top: (mark.y / total) * side,
              width: (mark.size / total) * side,
              height: (mark.size / total) * side,
            },
          ]}
        >
          {centre}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: plate,
    borderRadius: theme.radius.plate,
    overflow: 'hidden',
  },
  centre: { alignItems: 'center', justifyContent: 'center', position: 'absolute' },
});
